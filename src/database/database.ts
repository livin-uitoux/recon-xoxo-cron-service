import { Sequelize } from 'sequelize';
import { createSequelizeConnection } from '../helpers/dbConnectionHelper';

/**
 * XOXO Database Connection (Sequelize)
 * 
 * Uses centralized DB connection helper for consistent configuration.
 * Maintains backward compatibility with existing code.
 */
const sequelize = createSequelizeConnection('xoxo');

// Authenticate connection
sequelize.authenticate()
    .then(() => console.log('✅ Database connected successfully!'))
    .catch(err => console.error('❌ Database connection error:', err));

export { sequelize };

