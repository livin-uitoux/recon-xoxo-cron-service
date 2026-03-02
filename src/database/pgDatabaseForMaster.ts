import { Client } from 'pg';
import { createPgClient } from '../helpers/dbConnectionHelper';

/**
 * Master Database Connection (pg Client)
 * 
 * Uses centralized DB connection helper for consistent configuration.
 * Maintains backward compatibility with existing code.
 */
const client = createPgClient('master', {
  connectionTimeoutMillis: 10000,
}, true, 5);

export default client;