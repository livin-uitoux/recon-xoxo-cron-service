const { DataTypes } = require("sequelize");
const { sequelize } = require("../database"); // Adjust path as needed

const ErrorLog = sequelize.define(
  "reconErrorLogs",
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    isRefund:{
      type:DataTypes.BOOLEAN,
      default:false
    },
    errorMessage: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    userId :{
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    bankName: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    productName: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    merchantName: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    merchantCode: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    subBillerName: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    subBillerCode: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    timestamp: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    schema: "xoxoschema",
  }
 
);

export default ErrorLog


