import Sequelize from 'sequelize';
import { sequelize } from '../database';

const cronPrivileges = sequelize.define("cronPrivileges", {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true
    },
    cronJobName: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    endPoint: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    triggerMethod: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    description: {
        type: Sequelize.TEXT,
        allowNull: true,
    },
    keyColumns: {
        type: Sequelize.TEXT,
        allowNull: true,
    },
    isActive: {
        type: Sequelize.BOOLEAN,
        defaultValue: true,
        allowNull: false,
    },
    autoCronTiming: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    createdBy: {
        type: Sequelize.INTEGER,
        allowNull: true,
    },
    updatedBy: {
        type: Sequelize.INTEGER,
        allowNull: true,
    },
    deletedBy: {
        type: Sequelize.INTEGER,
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
    deletedAt: {
        type: Sequelize.DATE,
        allowNull: true,
    },
}, {
    collate: 'utf8mb4_general_ci',
    timestamps: false,
    schema: "xoxoschema",
    freezeTableName: true,
});

export default cronPrivileges;