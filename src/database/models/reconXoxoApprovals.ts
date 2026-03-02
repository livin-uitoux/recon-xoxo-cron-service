import Sequelize from 'sequelize';
import { sequelize } from '../database';

const reconXoxoApprovals = sequelize.define("reconXoxoApprovals", {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true
    },
    approvalRequestId: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    taskId: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    taskName: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    reconType: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    moduleName: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    description: {
        type: Sequelize.TEXT,
        allowNull: true,
    },
    transactionUniqueId: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    approvedDate: {
        type: Sequelize.DATE,
        allowNull: true,
    },
    twoWayConversionReason: {
        type: Sequelize.TEXT,
        allowNull: true,
    },
    disputeClearanceReason: {
        type: Sequelize.TEXT,
        allowNull: true,
    },
    rejectedReason: {
        type: Sequelize.TEXT,
        allowNull: true,
    },
    status: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    approvalRequestType: {
        type: Sequelize.STRING,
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
        defaultValue: Sequelize.NOW
    },
    raisedBy: {
        type: Sequelize.INTEGER,
        allowNull: true,
    },
    approvedBy: {
        type: Sequelize.INTEGER,
        allowNull: true,
    },
    createdBy: {
        type: Sequelize.INTEGER,
        allowNull: true,
    }
}, {
    collate: 'utf8mb4_general_ci',
    timestamps: true,
    schema: "xoxoschema",
    freezeTableName: true,
});

export default reconXoxoApprovals;