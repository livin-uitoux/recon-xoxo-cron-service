/**
 * Centralized Database Connection Helper
 * 
 * This helper provides a unified way to create database connections (Sequelize and pg Client)
 * across all services, eliminating hardcoded configurations and ensuring consistency.
 * 
 * Features:
 * - Centralized connection string creation
 * - Consistent environment variable handling
 * - Support for Sequelize (ORM) and pg Client (raw SQL)
 * - Automatic retry logic for connections
 * - Backward compatible with existing code
 */

import { Sequelize } from 'sequelize';
import { Client, ClientConfig } from 'pg';

/**
 * Database connection configuration interface
 */
export interface DbConnectionConfig {
  database: string;
  user: string;
  password: string;
  host: string;
  port: number;
  schema?: string;
  pool?: {
    max?: number;
    min?: number;
    acquire?: number;
    idle?: number;
  };
  timezone?: string;
  logging?: boolean | ((msg: string) => void);
}

/**
 * Get the appropriate host based on MODE and DOCKER environment variables
 * @returns The host string to use for database connection
 */
export const getDbHost = (): string => {
  const isDev = process.env.MODE === 'DEV';
  const isDocker = process.env.DOCKER === 'DEV';
  
  if (isDev && !isDocker) {
    return 'host.docker.internal';
  }
  
  return process.env.host || 'localhost';
};

/**
 * Get database connection configuration from environment variables
 * Supports different database naming conventions across services
 * 
 * @param dbType - Type of database: 'master', 'report', 'xoxo', or custom env var name
 * @param options - Optional overrides for configuration
 * @returns Database connection configuration
 */
export const getDbConfig = (
  dbType: 'master' | 'report' | 'xoxo' | string = 'xoxo',
  options?: Partial<DbConnectionConfig>
): DbConnectionConfig => {
  // Map database types to environment variable names
  const dbEnvMap: { [key: string]: string } = {
    master: process.env.masterdatabase || process.env.database || '',
    report: process.env.database_3 || process.env.reportdatabase || '',
    xoxo: process.env.database_1 || process.env.database || '',
  };

  // Get database name from environment or use provided
  const database = options?.database || dbEnvMap[dbType] || process.env.database_1 || '';
  const user = options?.user || process.env.user || 'postgres';
  const password = options?.password || process.env.password || '';
  const host = options?.host || getDbHost();
  const port = options?.port || (process.env.db_port ? Number(process.env.db_port) : 5432);

  // Schema mapping
  const schemaMap: { [key: string]: string } = {
    master: 'masterschema',
    report: 'reportschema',
    xoxo: 'xoxoschema',
  };

  const schema = options?.schema || schemaMap[dbType] || 'xoxoschema';

  // Default pool configuration (larger for xoxo engine)
  const defaultPool = {
    max: 50,
    min: 5,
    acquire: 60000,
    idle: 30000,
  };

  return {
    database,
    user,
    password,
    host,
    port,
    schema,
    pool: options?.pool || defaultPool,
    timezone: options?.timezone || '+05:30',
    logging: options?.logging !== undefined ? options.logging : ((msg: string) => msg.startsWith('Executing') ? null : console.log(msg)),
  };
};

/**
 * Create a Sequelize connection instance
 * 
 * @param dbType - Type of database: 'master', 'report', 'xoxo'
 * @param options - Optional configuration overrides
 * @returns Sequelize instance
 */
export const createSequelizeConnection = (
  dbType: 'master' | 'report' | 'xoxo' = 'xoxo',
  options?: Partial<DbConnectionConfig>
): Sequelize => {
  const config = getDbConfig(dbType, options);
  const isDev = process.env.MODE === 'DEV';

  const sequelizeOptions: any = {
    dialect: 'postgres',
    host: config.host,
    port: config.port,
    define: {
      schema: config.schema,
    },
    logging: config.logging,
    timezone: config.timezone,
    pool: config.pool,
    dialectOptions: {
      useUTC: false,
    },
  };

  // Add SSL configuration for production
  if (!isDev) {
    sequelizeOptions.dialectOptions.ssl = {
      require: true,
      rejectUnauthorized: false,
    };
  }

  return new Sequelize(
    config.database,
    config.user,
    config.password,
    sequelizeOptions
  );
};

/**
 * Create a pg Client connection configuration
 * 
 * @param dbType - Type of database: 'master', 'report', 'xoxo', or custom
 * @param options - Optional configuration overrides
 * @returns pg Client configuration
 */
export const createPgClientConfig = (
  dbType: 'master' | 'report' | 'xoxo' | string = 'xoxo',
  options?: Partial<DbConnectionConfig & { connectionTimeoutMillis?: number; max?: number }>
): ClientConfig => {
  const config = getDbConfig(dbType, options);
  const isDev = process.env.MODE === 'DEV';

  const clientConfig: ClientConfig = {
    user: config.user,
    host: config.host,
    database: config.database,
    password: config.password,
    port: config.port,
    connectionTimeoutMillis: (options as any)?.connectionTimeoutMillis || 10000,
  };

  // Add SSL configuration for production
  if (!isDev) {
    clientConfig.ssl = {
      require: true,
      rejectUnauthorized: false,
    } as any; // require is valid at runtime but not in TypeScript types
  }

  return clientConfig;
};

/**
 * Create a pg Client instance with automatic connection and retry logic
 * 
 * @param dbType - Type of database: 'master', 'report', 'xoxo', or custom
 * @param options - Optional configuration overrides
 * @param autoConnect - Whether to automatically connect (default: true)
 * @param retries - Number of retry attempts (default: 5)
 * @returns pg Client instance
 */
export const createPgClient = (
  dbType: 'master' | 'report' | 'xoxo' | string = 'xoxo',
  options?: Partial<DbConnectionConfig & { connectionTimeoutMillis?: number }>,
  autoConnect: boolean = true,
  retries: number = 5
): Client => {
  const clientConfig = createPgClientConfig(dbType, options);
  const client = new Client(clientConfig);

  if (autoConnect) {
    const connectWithRetry = async (attempts: number = retries): Promise<void> => {
      for (let i = 0; i < attempts; i++) {
        try {
          if (!(client as any)._connected) {
            await client.connect();
          }
          const dbName = getDbConfig(dbType).database;
          console.log(`✅ Database connected successfully! (${dbName})`);
          return;
        } catch (err: any) {
          console.error(`Database connection error (attempt ${i + 1}/${attempts}):`, err.message);
          if (i < attempts - 1) {
            console.log(`Retrying connection... (${i + 1}/${attempts})`);
            await new Promise(resolve => setTimeout(resolve, 2000));
          } else {
            console.error('Max retries reached. Could not connect to the database.');
            throw err;
          }
        }
      }
    };

    // Auto-connect in background
    (async () => {
      if (!(client as any)._connected) {
        await connectWithRetry();
      }
    })();
  }

  return client;
};

/**
 * Create a temporary pg Client configuration for one-time queries
 * This function returns the configuration object, not the client itself
 * Use this when you need to create a client manually but want consistent configuration
 * 
 * @param config - Database configuration object
 * @param connectionTimeoutMillis - Connection timeout in milliseconds (default: 10000)
 * @returns pg Client configuration
 */
export const createTempClientConfig = (
  config: {
    user: string;
    host: string;
    database: string;
    password: string;
    port: number;
    schema?: string;
  },
  connectionTimeoutMillis: number = 10000
): ClientConfig => {
  const isDev = process.env.MODE === 'DEV';
  const host = isDev && process.env.DOCKER !== 'DEV' ? 'host.docker.internal' : config.host;

  const clientConfig: ClientConfig = {
    user: config.user,
    host: host,
    database: config.database,
    password: config.password,
    port: config.port,
    connectionTimeoutMillis: connectionTimeoutMillis,
  };

  // Add SSL configuration for production
  if (!isDev) {
    clientConfig.ssl = {
      require: true,
      rejectUnauthorized: false,
    } as any; // require is valid at runtime but not in TypeScript types
  }

  return clientConfig;
};

/**
 * Create a temporary pg Client for one-time queries (auto-closes after use)
 * 
 * @param config - Database configuration object
 * @param query - SQL query to execute
 * @param statementTimeout - Query timeout in milliseconds (default: 300000 = 5 minutes)
 * @returns Query result
 */
export const executeQueryWithTempClient = async (
  config: {
    user: string;
    host: string;
    database: string;
    password: string;
    port: number;
    schema?: string;
  },
  query: string,
  statementTimeout: number = 300000
): Promise<{ success: true; data: any } | { success: false; error: string; details: any }> => {
  const clientConfig = createTempClientConfig(config);
  const client = new Client(clientConfig);

  try {
    await client.connect();
    await client.query(`SET statement_timeout = ${statementTimeout}`);
    const result = await client.query(query);
    return { success: true, data: result.rows };
  } catch (dbError: any) {
    console.error(`Error in ${config.database}:`, {
      message: dbError.message,
      code: dbError.code,
      routine: dbError.routine,
    });

    return {
      success: false,
      error: `Failure in ${config.database}: ${dbError.message}`,
      details: {
        message: dbError.message,
        code: dbError.code,
        routine: dbError.routine,
      },
    };
  } finally {
    await client.end();
  }
};

