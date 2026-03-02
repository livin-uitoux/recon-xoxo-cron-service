import { DataTypes } from 'sequelize';
import { sequelize } from '../database'; // your Sequelize instance

const ExceptionTaskLogs = sequelize.define('exceptionTaskLogs', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true,
  },
  taskId: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  totalAmount: {
    type: DataTypes.DECIMAL(18, 4),
    allowNull: false,
  },
  transactionCount: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  created_at: {
    type: DataTypes.DATE,
    defaultValue: DataTypes.NOW,
  },
}, {
  tableName: 'exceptionTaskLogs',
  schema: 'xoxoschema',
  timestamps: false,
});

export default ExceptionTaskLogs;
