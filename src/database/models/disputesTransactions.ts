import Sequelize from 'sequelize';
import { sequelize } from '../database';

const disputesTransactions = sequelize.define("disputesTransactions", {
    id: {
        allowNull: false,
        autoIncrement: true,
        primaryKey: true,
        type: Sequelize.INTEGER
    },
    merchantCode :{
        type: Sequelize.STRING,
        allowNull: true,
    },
    subBillerCode :{
        type: Sequelize.STRING,
        allowNull: true,
    },
    databaseName:{
        type: Sequelize.STRING(255),
        allowNull: true,
    },
    schemaName:{
        type: Sequelize.STRING(255),
        allowNull: true,
    },
    tableName:{
        type: Sequelize.STRING(255),
        allowNull: true,
    },
    transaction : {
        type: Sequelize.JSON,
        allowNull: true,
    },
    productName:{
        type: Sequelize.STRING,
        allowNull:true
    },
    transactionStatus: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    acquirerPricingDetails : {
        type: Sequelize.JSON,
        allowNull: true,
    },
    merchantPricingDetails:{
        type: Sequelize.JSON,
        allowNull: true,
    },
    reconCreateId:{
        type: Sequelize.JSONB,
        allowNull: true,
    },
    reconRecordDetailsId:{
        type: Sequelize.STRING,
        allowNull: true,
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
        allowNull: true,
    },
    transactionUniqueId: {
        type: Sequelize.STRING(100),
        // type: Sequelize.BIGINT,
        allowNull: true,
        // unique: true
    },
    disputeAmount:{
        type: Sequelize.DECIMAL(15, 2),
        allowNull: true,
    },
    amount: {
        type: Sequelize.DECIMAL(15, 2),
        allowNull: false,
    },
    transactionDate: {
        // type: Sequelize.DATEONLY,
        type: Sequelize.STRING,  // DATEONLY stores just the date (YYYY-MM-DD)
        allowNull: true,
    },
    settlementTat :{
        type: Sequelize.TEXT,
        allowNull: true,
    },
    camsPayAmount :{
        type: Sequelize.DECIMAL(15, 2),
        allowNull: true,
    },
     merchantName :{
        type: Sequelize.STRING,
        allowNull: true,
     },
   subBillerName : {
    type: Sequelize.STRING,
    allowNull: true,
},
acquirerName:{
    type: Sequelize.STRING,
        allowNull: true,
},
    acquirerAmount :{
        type: Sequelize.DECIMAL(15, 2),
        allowNull: true,
    },
    escrowAmount :{
        type: Sequelize.DECIMAL(15, 2),
        allowNull: true,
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
        type: Sequelize.DATEONLY,
        allowNull: true,
    },
    paymentType: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    status: {
        // type: Sequelize.ENUM('CAPTURED', 'FAILED', 'BOUNCED'),
        type: Sequelize.STRING,
        allowNull: false,
    },
    disputeStatus: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: '3', // Pending'
        comment: '1: Approved, 0: Waiting for Approval, 2: Rejected, 3: Pending',
    },    
    discrepancy: {
        type: Sequelize.BOOLEAN,
        defaultValue: false,
        allowNull: false,
    },
    disputeReason: {
        type: Sequelize.TEXT,
        allowNull: true,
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
    timestamps: true,
    schema: "xoxoschema",
    freezeTableName: true,
});

export default disputesTransactions;