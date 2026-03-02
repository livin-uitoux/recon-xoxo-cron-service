import Sequelize from "sequelize";
import { sequelize } from "../database";

const reconRecordDetails = sequelize.define(
  "reconRecordDetails",
  {
    id: {
      allowNull: false,
      autoIncrement: true,
      primaryKey: true,
      type: Sequelize.INTEGER,
    },
    taskId: {
      type: Sequelize.STRING,
      allowNull: true,
      unique:true
    },
    taskName: {
      type: Sequelize.STRING,
      allowNull: true,
    },
    escrowAmount: {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: true,
      defaultValue: 0,
    },
    reconRunType: {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },

    // we added this for refund or charge back
    isRefundOrCharge: {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    refundTemplateId:{
      type: Sequelize.INTEGER,
       allowNull: true,
    },
   refundSheetType : {
       type: Sequelize.INTEGER,
       allowNull: true,
   },


    excessDisputedAmount: {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: true,
      defaultValue: 0,
    },
    totalSettlementAmount: {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: true,
      defaultValue: 0,
    },
    acquirerFee: {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: true,
      defaultValue: 0,
    },
    camsPayServiceCharge: {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: true,
      defaultValue: 0,
    },
    excessAmount: {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: true,
      defaultValue: 0,
    },
    totalAmount: {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: true,
    },
    excessCount: {
      type: Sequelize.INTEGER,
      allowNull: true,
      defaultValue: 0,
    },
    totalSuccessAmount: {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: true,
      defaultValue: 0,
    },
    totalSuccessCount: {
      type: Sequelize.INTEGER,
      allowNull: true,
      defaultValue: 0,
    },
    excessDisputedCount: {
      type: Sequelize.INTEGER,
      allowNull: true,
      defaultValue: 0,
    },
    productName: {
      type: Sequelize.STRING,
      allowNull: false,
    },
    bankName: {
      type: Sequelize.STRING,
      allowNull: false,
    },
    reconType: {
      type: Sequelize.STRING,
      allowNull: true,
    },
    documentLength: {
      type: Sequelize.INTEGER,
      allowNull: true,
    },
    redisId: {
      type: Sequelize.STRING,
      allowNull: true,
    },
    merchantSettlement: {
      type: Sequelize.JSONB,
    },
    merAndAcqNetAndGross: {
      type: Sequelize.JSONB,
    },
    temporaryTransactionDetailsId: {
      type: Sequelize.INTEGER,
      allowNull: true,
    },
    merchantCount: {
      type: Sequelize.INTEGER,
      allowNull: true,
    },
    timeTable: {
      type: Sequelize.JSONB,
    },
    startTime: {
      type: Sequelize.DATE,
      allowNull: true,
    },
    endTime: {
      type: Sequelize.DATE,
      allowNull: true,
    },
    reconStatus: {
      type: Sequelize.STRING,
      allowNull: false,
    },
    runBy: {
      type: Sequelize.INTEGER,
      allowNull: true,
    },
    approvedBy: {
      type: Sequelize.INTEGER,
      allowNull: true,
    },
    approvalStatus: {
      type: Sequelize.STRING,
      allowNull: true,
      comment: "1: Approved, 0: Waiting for Approval, null: No status",
    },
    notes: {
      type: Sequelize.TEXT,
      allowNull: true,
    },
    twoWayConversionReason: {
      type: Sequelize.TEXT,
      allowNull: true,
    },
    transactionType: {
      type: Sequelize.BOOLEAN,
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
  },
  {
    collate: "utf8mb4_general_ci",
    timestamps: true,
    schema: "xoxoschema",
    tableName: "reconRecordDetails",

    hooks: {
      afterCreate: async (record: any, options: any) => {
        const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, "");
        const incrementPart = `00${record.id}`.slice(-3);
        const taskId = `R${datePart}${incrementPart}`;

        // Update the taskId now that ID is known
        await record.update({ taskId }, { transaction: options.transaction });
      },
    },
  }
);

export default reconRecordDetails;
