import Sequelize from 'sequelize';
import { sequelize } from '../database';

const activityLogs = sequelize.define('activityLogs', {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true
    },
    userId: {
        type: Sequelize.INTEGER,
        allowNull: true,
    },
    taskId: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    taskName: {
        type: Sequelize.INTEGER,
        allowNull: true,
    },
    title: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    description: {
        type: Sequelize.TEXT,
        allowNull: true,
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
    },
    createdBy: {
        type: Sequelize.INTEGER,
        allowNull: true,
    },
}, {
    schema: "xoxoschema",
    collate: 'utf8mb4_general_ci',
    timestamps: true,
});

export default activityLogs;
