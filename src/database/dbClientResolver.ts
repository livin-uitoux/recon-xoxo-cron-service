import client from "../database/pgDatabaseForMaster";
import clientReport from "../database/pgDatabaseForReport";
import { sequelize } from "../database/database";
import { Client } from "pg";
export const getDbClient = (source: string) => {
  switch (source) {
    case "master":
      return client;
    case "reportschema":
      return clientReport;
    case "xoxo":
      return sequelize;
    default:
      throw new Error(`Invalid source provided: ${source}`);
  }

};


// export const getMultiDB = async (config:any) => {
//   try {

//             try {
//               const clientResolve :any = new Client({
//                 user: config.user,
//                 host: config.host,
//                 database: config.database,
//                 password: config.password,
//                 port: config.port,
//                 ssl: { rejectUnauthorized: false },
//               }); 
//               await clientResolve.connect();
//               await clientResolve.query(`SET statement_timeout = 50000`); // 30 sec for wait to query excuting
//               const clientResolve.query(``)
//             } catch (dbError: any) {
//               console.error(`Error in ${config.database}:`, {
//                 message: dbError.message,
//                 code: dbError.code,
//                 routine: dbError.routine,
//               });
//               throw new Error(`Failure for ${config.database}: ${dbError.message}`);
//             } finally {
//               await clientResolve.end();
//             }

//   } catch (error) {
//     throw error
//   }
// }


// export const getMultiDB = async (config: {
//   user: string;
//   host: string;
//   database: string;
//   password: string;
//   port: number;
// },query:any) => {
//   const client = new Client({
//     user: config.user,
//     host: config.host,
//     database: config.database,
//     password: config.password,
//     port: config.port,
//     ssl: { rejectUnauthorized: false },
//   });

//   try {
//     await client.connect();
//     await client.query(`SET statement_timeout = 50000`); // 50 sec query timeout

//     // Perform your query here, for example:
//     // const result = await client.query('SELECT * FROM some_table');
//     // return result.rows;
//     return await client.query(query)
//   } catch (dbError: any) {
//     console.error(`Error in ${config.database}:`, {
//       message: dbError.message,
//       code: dbError.code,
//       routine: dbError.routine,
//     });
//     throw new Error(`Failure for ${config.database}: ${dbError.message}`);
//   } finally {
//     await client.end();
//   }
// };




import { executeQueryWithTempClient } from '../helpers/dbConnectionHelper';

/**
 * Execute query on multiple databases using centralized helper
 * 
 * @param config - Database configuration
 * @param query - SQL query to execute
 * @returns Query result
 */
export const getMultiDB = async (
  config: {
    user: string;
    host: string;
    database: string;
    password: string;
    port: number;
    schema?: string;
  },
  query: string
): Promise<{ success: true; data: any } | { success: false; error: string; details: any }> => {
  return executeQueryWithTempClient(config, query, 300000);
};
