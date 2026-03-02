import Sequelize from 'sequelize';
import { sequelize } from '../database';
import { DataTypes, Model } from "sequelize";

const taskLogs = sequelize.define("taskLogs",
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    reconId: {
      type: DataTypes.STRING,
      allowNull: true, // Initially NULL, updated later
    },
    acquirerName: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    productName: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    startTime: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
    },
    endTime: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    executionTime: {
      type: DataTypes.DOUBLE,
      allowNull: true,
    },
    initialTotalCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
    fullyVerifiedCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
    merchantCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
    status: {
      type: DataTypes.ENUM("IN_PROGRESS", "SUCCESS", "FAILED"),
      allowNull: false,
      defaultValue: "IN_PROGRESS",
    },
    errorMessage: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
  },
  {
    schema: "xoxoschema",
    modelName: "TaskLog",
    tableName: "taskLogs",
    timestamps: false,
  }
);

export default taskLogs;