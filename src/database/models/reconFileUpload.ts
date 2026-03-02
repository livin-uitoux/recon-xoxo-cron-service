import Sequelize from 'sequelize';
import { sequelize } from '../database';
import { create } from 'domain';

const reconFileUpload = sequelize.define("reconFileUpload", {
    id: {
        allowNull: false,
        autoIncrement: true,
        primaryKey: true,
        type: Sequelize.INTEGER
    },
    taskId: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    // bankType : {
    //     type: Sequelize.ENUM('Acquirer','Escrow'),
    //     allowNull: true, 
    // },
    bankType: {
        type: Sequelize.STRING,
        allowNull: true,
        validate: {
            isIn: [['Acquirer', 'Escrow']],
        }
    },
    fileType : {
        type: Sequelize.STRING,
        allowNull: true,
    },
    fileName: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    productName: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    bankName: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    documentCount: {
        type: Sequelize.INTEGER,
        allowNull: true,
    },
    totalAmount: {
        type: Sequelize.DECIMAL(15, 2),
        allowNull: true,
    },
    date: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    status: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    uploadBy: {
        type: Sequelize.INTEGER,
        allowNull: true,
    },
    errorCount: {
        type: Sequelize.INTEGER,
        allowNull: true,
    },
    errorFiles: {
        type: Sequelize.JSONB,
        allowNull: true,
    },
    folderName: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    initialfolderName: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    errorFolderName: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    notes: {
        type: Sequelize.TEXT,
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
    createdAt: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
        allowNull: true,
    },
    updatedAt: {
        allowNull: true,
        type: Sequelize.DATE,
    },
},{
    collate: 'utf8mb4_general_ci',
    timestamps: true,
    schema: "xoxoschema",
    freezeTableName: true,
})


export default reconFileUpload;



