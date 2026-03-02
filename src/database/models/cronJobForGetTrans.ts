import Sequelize from "sequelize";
import { sequelize } from "../database";
import moment from "moment";
const cronJobForGetTrans = sequelize.define(
  "cronJobForGetTrans",
  {
    id: {
      type: Sequelize.BIGINT,
      autoIncrement: true,
      allowNull: false,
      primaryKey: true,
    },
    errorMessage: {
      type: Sequelize.TEXT,
      allowNull: true,
    },
    executionTime: {
      type: Sequelize.STRING,
      allowNull: true,
    },
    totalCount: {
      type: Sequelize.INTEGER,
      allowNull: true,
    },
    status: {
      type: Sequelize.ENUM("Pending", "In Progress", "Completed", "Failed"),
      defaultValue: "Pending",
      allowNull: false,
    },
    db_name: {
        type: Sequelize.STRING(255),
        allowNull: false,
      },
      schema_name: {
        type: Sequelize.STRING(255),
        allowNull: false,
      },
      table_name: {
        type: Sequelize.STRING(255),
        allowNull: false,
      },
    skipCount: {
      type: Sequelize.INTEGER,
      allowNull: true,
    },
    lastTransactionDate: {
      type:Sequelize.TEXT, 
      allowNull: true,

    },

    // lastTransactionDate: {
    //   type: Sequelize.DATE, // ✅ New column added
    //   allowNull: true,
    //   get() {
    //     // Ensure it's always returned in ISO format
    //     const rawValue = this.getDataValue("lastTransactionDate");
    //     return rawValue ? moment.utc(rawValue).toISOString() : null;
    //   },
    // },
    startDate: {
      type: Sequelize.DATE, // ✅ New column added
      allowNull: true,
      get() {
        // Ensure it's always returned in ISO format
        const rawValue = this.getDataValue("startDate");
        return rawValue ? moment.utc(rawValue).toISOString() : null;
      },
    },
    endDate: {
      type: Sequelize.DATE, // ✅ New column added
      allowNull: true,
      get() {
        // Ensure it's always returned in ISO format
        const rawValue = this.getDataValue("endDate");
        return rawValue ? moment.utc(rawValue).toISOString() : null;
      },
    },
    offset: {
      type: Sequelize.JSONB,
      defaultValue: 0,
      allowNull: true,
    },
    lastTransRefNo: {
      type: Sequelize.TEXT,
      allowNull: true,
    },
    batchSize: {
      type: Sequelize.INTEGER,
      allowNull: false,
    },
  },
  {
    collate: "utf8mb4_general_ci",
    timestamps: true,
    schema: "xoxoschema",
    freezeTableName: true,
  }
);

export default cronJobForGetTrans;
