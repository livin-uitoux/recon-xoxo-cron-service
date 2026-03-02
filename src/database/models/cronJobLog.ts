import Sequelize from 'sequelize';
import { sequelize } from '../database';

const cronJobLog = sequelize.define('cronJobLog', {
    id: {
        type: Sequelize.BIGINT,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true
    },
    jobName: {
        type: Sequelize.STRING(255),
        allowNull: false
    },
    apiEndpoint: {
        type: Sequelize.TEXT,
        allowNull: false
    },
    status: {
        type: Sequelize.ENUM('Pending', 'In Progress', 'Completed', 'Failed'),
        defaultValue: 'Pending',
        allowNull: false
    },
    startTime: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
        allowNull: true
    },
    endTime: {
        type: Sequelize.DATE,
        allowNull: true
    },
    executionTime: {
        type: Sequelize.STRING,
        allowNull: true
    },
    responseMessage: {
        type: Sequelize.TEXT,
        allowNull: true
    },
    createdAt: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
        allowNull: false
    },
    updatedAt: {
        allowNull: true,
        type: Sequelize.DATE,
    },
    remarks: {
        type: Sequelize.TEXT,
        allowNull: true
    }
}, {
    collate: 'utf8mb4_general_ci',
    timestamps: true,
    schema: "xoxoschema",
    freezeTableName: true,
});

export default cronJobLog;
