import Sequelize from 'sequelize';
import { sequelize } from '../database';

const cronExecutionLogs = sequelize.define("cronExecutionLogs", {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true
    },
    cronPrivilegeId: {
        type: Sequelize.INTEGER,
        allowNull: false,
    },
    userId: {
        type: Sequelize.INTEGER,
        allowNull: true,
    },
    triggerMode: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    startTime: {
        type: Sequelize.DATE,
        allowNull: true,
    },
    endTime: {
        type: Sequelize.DATE,
        allowNull: true,
    },
    remarks: {
        type: Sequelize.TEXT,
        allowNull: true,
    },
    createdAt: {
        type: Sequelize.DATE,
        allowNull: true,
    },
    updatedAt: {
        type: Sequelize.DATE,
        allowNull: true,
    },
}, {
    collate: 'utf8mb4_general_ci',
    timestamps: false,
    schema: "xoxoschema",
    freezeTableName: true,
});

export default cronExecutionLogs;