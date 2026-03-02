import {sequelize} from "../database";
import Sequelize from "sequelize";
// Define the ReconciliationData model
const temporaryTransactionDetails = sequelize.define('temporaryTransactionDetails',{
  id: {
    type: Sequelize.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  product_name: {
    type: Sequelize.STRING,
    // allowNull: false,
  },
  settlement_Type: {
    type: Sequelize.STRING,
    // allowNull: false,
  },
  bankName: {
    type: Sequelize.STRING,
    // allowNull: false,
  },
  // totalAmount : {
  //   type: Sequelize.INTEGER,
  //   // allowNull: false,
  // },
  totalAmount: {
    type: Sequelize.DECIMAL(15,4), // Allows decimals
    allowNull: false,
  },  
  // transactionDetails: {
  //   type: Sequelize.JSONB,
  //   allowNull: false,
    // validate: {
    //   uniqueTransactionIds(value:any) {
    //     const transactionRefNos = value.map((item:any) => item.customer_ref_no);
    //     const uniqueTransactionRefNos = [...new Set(transactionRefNos)];
    //     if (transactionRefNos.length !== uniqueTransactionRefNos.length) {
    //       throw new Error('Duplicate transaction_ref_no found in transaction_details array');
    //     }
    //   },
    // },
  // },
    transactionDetails: {
    type: Sequelize.BLOB, 
    allowNull: false,
  },
  merchantCount : {
    type: Sequelize.INTEGER,
    // allowNull : true
  },
  merchantOnboardingDetails: {
    type: Sequelize.JSONB,
    // allowNull: true,
  },
  aquirerOnboardingDetails: {
    type: Sequelize.JSONB,
    // allowNull: true,
  },
  created_at: {
    type: Sequelize.DATE,
    defaultValue: Sequelize.NOW,
  },
  updated_at: {
    type: Sequelize.DATE,
    defaultValue: Sequelize.NOW,
  },
}, {
  schema: "xoxoschema",
  tableName: 'temporaryTransactionDetails',
  timestamps: false, // Disable default `createdAt` and `updatedAt` fields
})

// Synchronize the model with the database (creates the table if it doesn't exist)

export default  temporaryTransactionDetails;

