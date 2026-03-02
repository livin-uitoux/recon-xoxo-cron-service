import Sequelize from 'sequelize';
import { sequelize } from '../database';

const transactionsDetails = sequelize.define("transactionsDetails", {
    id: {
        allowNull: false,
        autoIncrement: true,
        primaryKey: true,
        type: Sequelize.INTEGER
    },
    merchantId: {
        type: Sequelize.INTEGER,
        allowNull: false,
    },
    subBillerId: {
        type: Sequelize.INTEGER,
        allowNull: false,
    },
    productId: {
        type: Sequelize.INTEGER,
        allowNull: false,
    },
    acquirerId: {
        type: Sequelize.INTEGER,
        allowNull: false,
    },
    reconRecordDetailsId:{
        type: Sequelize.STRING,
        allowNull: true,
    },
    transactionUniqueId: {
        type: Sequelize.STRING(100),
        allowNull: true,
        // unique: true
    },
    amount: {
        type: Sequelize.DECIMAL(15, 2),
        allowNull: false,
    },
    transactionDate: {
        type: Sequelize.STRING,  // DATEONLY stores just the date (YYYY-MM-DD)
        allowNull: false,
    },
    acquirerPrice: {
        type: Sequelize.DECIMAL(15, 2),
        allowNull: false,
    },
    merchantPrice: {
        type: Sequelize.DECIMAL(15, 2),
        allowNull: false,
    },
    mccCode: {
        type: Sequelize.STRING(100),
        allowNull: false,
    },
    requestDate: {
        type: Sequelize.DATEONLY,  // DATEONLY stores just the date (YYYY-MM-DD)
        allowNull: true,
    },
    paymentType: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    status: {
        type: Sequelize.STRING(50),
        allowNull: false,
    },
    createdBy: {
        type: Sequelize.INTEGER,
        allowNull: false,
    },
    updatedBy: {
        type: Sequelize.INTEGER,
        allowNull: false,
    },
    createdAt: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
        allowNull: false,
    },
    updatedAt: {
        allowNull: true,
        type: Sequelize.DATE,
    },
}, {
    collate: 'utf8mb4_general_ci',
    schema: "xoxoschema",
    timestamps: true,
    freezeTableName: true,
});

export default transactionsDetails;