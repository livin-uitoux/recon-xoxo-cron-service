import Sequelize from 'sequelize';
import { sequelize } from '../database';

const camspayMismatchLogs = sequelize.define('camspayMismatchLogs', {
  id: {
    type: Sequelize.INTEGER,
    autoIncrement: true,
    allowNull: false,
    primaryKey: true
  },
  camspay_ref_no: {
    type: Sequelize.STRING,
    allowNull: false
  },
  issues: {
    type: Sequelize.ARRAY(Sequelize.TEXT),
    allowNull: false
  },
  correct_data: {
    type: Sequelize.JSONB,
    allowNull: false
  },
  mismatch_logged_at: {
    type: Sequelize.DATE,
    allowNull: false,
    defaultValue: Sequelize.NOW
  },
  createdAt: {
    allowNull: true,
    type: Sequelize.DATE,
    defaultValue: Sequelize.NOW
  },
  updatedAt: {
    allowNull: true,
    type: Sequelize.DATE,
    defaultValue: Sequelize.NOW,
    set(val) {
      this.setDataValue('updatedAt', new Date());
    }
  }
}, {
  schema: 'xoxoschema',
  collate: 'utf8mb4_general_ci',
  timestamps: true
});

export default camspayMismatchLogs;
