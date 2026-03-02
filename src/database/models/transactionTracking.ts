import Sequelize from "sequelize";
import { sequelize } from "../database";

const transactionTracking = sequelize.define(
  "transactionTracking",
  {
    id: {
      allowNull: false,
      autoIncrement: true,
      primaryKey: true,
      type: Sequelize.INTEGER,
    },
    taskName :{
      type: Sequelize.STRING,
      allowNull: true,
    },
    taskId : {
      type: Sequelize.STRING,
      allowNull: true,
    },
    childTaskName:{
      type: Sequelize.STRING,
      allowNull: true,
    },
    reconTaskIds: {
      type: Sequelize.JSONB,
      allowNull: true,
    },
    totalSuccessAmount: {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: false,
    },
    status: {
      type: Sequelize.STRING,
      allowNull: true,
    },
    totalSuccessCount: {
      type: Sequelize.INTEGER,
      allowNull: true,
    },
    childReconId: {
      type: Sequelize.STRING,
      allowNull: true,
    },
    amountMismatchCount: {
      type: Sequelize.INTEGER,
      allowNull: true,
      defaultValue: 0
    },
    totalDisputeCount: {
      type: Sequelize.INTEGER,
      allowNull: true,
    },
    totalExcessDisputeCount: {
      type: Sequelize.INTEGER,
      allowNull: true,
    },
    totalExcessSuccessCount: {
      type: Sequelize.INTEGER,
      allowNull: true,
    },
    totalExcessCount: {
      type: Sequelize.INTEGER,
      allowNull: true,
    },
    totalExcessSuccessAmount: {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: false,
    },
    totalExcessDisputeAmount: {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: false,
    },
    totalDisputedAmount: {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: false,
    },
    totalExcessAmount: {
      type: Sequelize.DECIMAL(15, 2),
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
  },
  {
    collate: "utf8mb4_general_ci",
    timestamps: true,
    schema: "xoxoschema",
    freezeTableName: true,
  }
);

export default transactionTracking;
