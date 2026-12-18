import { temporaryTransactionDetails } from "../../database/models";
import reconRecordDetails from "../../database/models/reconRecordDetails";
import moment from "moment-timezone";
import merchantAndSubBiller from "./merchantAndSubbiller";
import acquirerCheck from "./acquirerCheck";
import { transactionUnCompressed } from "../../helpers/generalHelper"
import { buildMerchantSubVendorTaskKey } from "../../helpers/reconPricingCalculate";
import AzureRedis from "../../services/redis";
const istTimestamp = moment
  .utc()
  .tz("Asia/Kolkata")
  .format("YYYY-MM-DD hh:mm A");

class Record {
  constructor() { }

  private mergeTransactionsByRef(existing: any[], incoming: any[]) {
    const byRef = new Map<string, any>();
    for (const txn of existing) {
      if (txn?.camspay_ref_no) byRef.set(txn.camspay_ref_no, txn);
    }
    for (const txn of incoming) {
      if (txn?.camspay_ref_no) byRef.set(txn.camspay_ref_no, txn);
    }
    return Array.from(byRef.values());
  }

  async updateDocumentLength(id: any, length: number) {
    await reconRecordDetails.update(
      { documentLength: length },
      { where: { id } }
    );
  }

  // create Record
  async createRecord(
    reconType: boolean,
    productName: any,
    bankName: any,
    length: number
  ) {
    const date = new Date().toLocaleString("en-US", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });

    const formattedDate = date
      .replace(",", "") // Remove the comma
      .replace(/\//g, "-") // Convert slashes to dashes
      .replace(" ", "_"); // Replace space before AM/PM with an underscore

    // console.log(formattedDate, "istTimestamp ....");

    const getResult: any = await reconRecordDetails.create({
      productName,
      bankName,
      // taskName: `${reconType == true ? '3W' : '2W'}_${productName}_${bankName}_${istTimestamp.split(' ')[0]}_${istTimestamp.split(' ')[1]}_${istTimestamp.split(' ')[2]}`,
      taskName: `${reconType == true ? "3W" : "2W"
        }_${productName}_${bankName}_${formattedDate}`,
      timeTable: [
        {
          timeStamp: istTimestamp, // Current timestamp in IST
          reconStatus: "initial",
          note: "create new transaction details",
        },
      ],
      reconStatus: "initial",
      startTime: istTimestamp,
      documentLength: length,
    });
    try {
      // console.log(getResult ," getResult . .....");

      return getResult;
    } catch (error) {
      throw new Error();
    }
  }

  // update Record After Check Merchant And Sub
  async updateRecordAfterCheckMerchantAndSub(
    id: any,
    temporaryTransactionDetailsId: number,
    merchantCount: number
  ) {
    try {
      const istTimestamp = moment()
        .tz("Asia/Kolkata")
        .format("YYYY-MM-DD HH:mm:ss"); // Get current time in IST (ISO format)

      // Find the record by ID
      const getResult: any = await reconRecordDetails.findOne({
        where: { id },
      });

      if (!getResult) {
        throw new Error(`Record with ID ${id} not found`);
      }

      // Update the timeTable column
      const updatedTimeTable = [
        ...(getResult.timeTable || []), // Retain existing entries in timeTable
        {
          timeStamp: istTimestamp, // Current timestamp in IST
          reconStatus: "Pending", // New status
          note: "check the merchant and subBiller Details from Database",
        },
      ];

      // Update the record
      await reconRecordDetails.update(
        {
          timeTable: updatedTimeTable,
          temporaryTransactionDetailsId,
          merchantCount,
        },
        { where: { id } } // Update condition
      );

      // Fetch the updated record to return
      //   const updatedRecord = await reconRecordDetails.findOne({
      //     where: { id },
      //   });

      //   return updatedRecord;
    } catch (error) {
      console.error("Error updating record:", error);
      throw new Error("Failed to update record");
    }
  }

  // update Record After Check Merchant And Sub
  async updateRecordAfterUploadToRedis(
    id: any,
    redisId: string,
    reconType: string,
    merchantCount: number,
    groupedTransactions: any,
    threeWayOrTwoWay: any,
    totalAmount: any
  ) {
    try {
      console.log(`✅ Updating record after Redis upload - Merchants: ${merchantCount}, Total Amount: ${totalAmount}`);

      const istTimestamp = moment()
        .tz("Asia/Kolkata")
        .format("YYYY-MM-DD HH:mm:ss"); // Get current time in IST (ISO format)

      // Find the record by ID
      const getResult: any = await reconRecordDetails.findOne({
        where: { id },
      });

      if (!getResult) {
        throw new Error(`Record with ID ${id} not found`);
      }

      // Update the timeTable column
      const updatedTimeTable = [
        ...(getResult.timeTable || []), // Retain existing entries in timeTable
        {
          timeStamp: istTimestamp, // Current timestamp in IST
          reconStatus: "complete", // New status
          note: `upload to redis with ${redisId}`,
        },
      ];

      // Update the record
      await reconRecordDetails.update(
        {
          timeTable: updatedTimeTable,
          redisId,
          reconType,
          reconStatus: "BACKLOG",
          merchantCount,
          merchantSettlement: groupedTransactions,
          reconRunType: threeWayOrTwoWay,
          totalAmount,
        },
        { where: { id } } // Update condition
      );

      // Fetch the updated record to return
      //   const updatedRecord = await reconRecordDetails.findOne({
      //     where: { id },
      //   });
      //   return updatedRecord;
    } catch (error) {
      console.error("Error updating record:", error);
      throw new Error("Failed to update record");
    }
  }

  async createRecordForTask(
    reconType: boolean,
    productName: any,
    bankName: any,
    length: number,
    rollback: any
  ) {
    const date = new Date().toLocaleString("en-US", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });

    const formattedDate = date
      .replace(",", "") // Remove the comma
      .replace(/\//g, "-") // Convert slashes to dashes
      .replace(" ", "_"); // Replace space before AM/PM with an underscore

    // console.log(formattedDate, "istTimestamp ....");

    const getResult: any = await reconRecordDetails.create({
      productName,
      bankName,
      // taskName: `${reconType == true ? '3W' : '2W'}_${productName}_${bankName}_${istTimestamp.split(' ')[0]}_${istTimestamp.split(' ')[1]}_${istTimestamp.split(' ')[2]}`,
      taskName: `${reconType == true ? "3W" : "2W"
        }_${productName}_${bankName}_${formattedDate}`,
      timeTable: [
        {
          timeStamp: istTimestamp, // Current timestamp in IST
          reconStatus: "initial",
          note: "create new transaction details",
        },
      ],
      reconStatus: "initial",
      startTime: istTimestamp,
      documentLength: length,
  
  }
  // , { transaction: rollback }
);
    try {
      // console.log(getResult ," getResult . .....");

      return getResult;
    } catch (error) {
      throw new Error();
    }
  }

  async updateRecordAfterCheckMerchantAndSubForReTask(
    id: any,
    temporaryTransactionDetailsId: number,
    merchantCount: number,
    rollback: any
  ) {
    try {
      const istTimestamp = moment()
        .tz("Asia/Kolkata")
        .format("YYYY-MM-DD HH:mm:ss"); // Get current time in IST (ISO format)

      // Find the record by ID
      const getResult: any = await reconRecordDetails.findOne({
        where: { id },
      });

      if (!getResult) {
        throw new Error(`Record with ID ${id} not found`);
      }

      // Update the timeTable column
      const updatedTimeTable = [
        ...(getResult.timeTable || []), // Retain existing entries in timeTable
        {
          timeStamp: istTimestamp, // Current timestamp in IST
          reconStatus: "Pending", // New status
          note: "check the merchant and subBiller Details from Database",
        },
      ];

      // Update the record
      await reconRecordDetails.update(
        {
          timeTable: updatedTimeTable,
          temporaryTransactionDetailsId,
          merchantCount,
        },
        { where: { id }, transaction: rollback } // Update condition
      );

      // Fetch the updated record to return
      //   const updatedRecord = await reconRecordDetails.findOne({
      //     where: { id },
      //   });

      //   return updatedRecord;
    } catch (error) {
      console.error("Error updating record:", error);
      throw new Error("Failed to update record");
    }
  }

  async updateRecordAfterUploadToRedisForReTask(
    id: any,
    redisId: string,
    reconType: string,
    merchantCount: number,
    groupedTransactions: any,
    threeWayOrTwoWay: any,
    totalAmount: any,
    rollback: any
  ) {
    try {
      console.log(`✅ Updating record after Redis upload - Merchants: ${merchantCount}, Total Amount: ${totalAmount}`);

      const istTimestamp = moment()
        .tz("Asia/Kolkata")
        .format("YYYY-MM-DD HH:mm:ss"); // Get current time in IST (ISO format)

      // Find the record by ID
      const getResult: any = await reconRecordDetails.findOne({
        where: { id },
      });

      if (!getResult) {
        throw new Error(`Record with ID ${id} not found`);
      }

      // Update the timeTable column
      const updatedTimeTable = [
        ...(getResult.timeTable || []), // Retain existing entries in timeTable
        {
          timeStamp: istTimestamp, // Current timestamp in IST
          reconStatus: "complete", // New status
          note: `upload to redis with ${redisId}`,
        },
      ];

      // Update the record
      await reconRecordDetails.update(
        {
          timeTable: updatedTimeTable,
          redisId,
          reconType,
          reconStatus: "BACKLOG",
          merchantCount,
          merchantSettlement: groupedTransactions,
          reconRunType: threeWayOrTwoWay,
          totalAmount,
        },
        { where: { id }, transaction: rollback } // Update condition
      );

      // Fetch the updated record to return
      //   const updatedRecord = await reconRecordDetails.findOne({
      //     where: { id },
      //   });
      //   return updatedRecord;
    } catch (error) {
      console.error("Error updating record:", error);
      throw new Error("Failed to update record");
    }
  }

  async updateRecordAfterUploadToRedisFromCron(
    id: any,
    redisId: string,
    reconType: string,
    merchantCount: number,
    groupedTransactions: any,
    threeWayOrTwoWay: any,
    totalAmount: any
  ) {
    try {
      console.log(`✅ Updating record after Redis upload - Merchants: ${merchantCount}, Total Amount: ${totalAmount}`);

      const istTimestamp = moment()
        .tz("Asia/Kolkata")
        .format("YYYY-MM-DD HH:mm:ss"); // Get current time in IST (ISO format)

      // Find the record by ID
      const getResult: any = await reconRecordDetails.findOne({
        where: { id },
      });

      if (!getResult) {
        throw new Error(`Record with ID ${id} not found`);
      }

      // Update the timeTable column
      const updatedTimeTable = [
        ...(getResult.timeTable || []), // Retain existing entries in timeTable
        {
          timeStamp: istTimestamp, // Current timestamp in IST
          reconStatus: "complete", // New status
          note: `upload to redis with ${redisId}`,
        },
      ];

      // Update the record
      await reconRecordDetails.update(
        {
          timeTable: updatedTimeTable,
          redisId,
          reconType,
          reconStatus: "BACKLOG",
          merchantCount,
          merchantSettlement: groupedTransactions,
          reconRunType: threeWayOrTwoWay,
          transactionType: threeWayOrTwoWay ? false : true,
          totalAmount,
        },
        { where: { id } } // Update condition
      );

      // Fetch the updated record to return
      //   const updatedRecord = await reconRecordDetails.findOne({
      //     where: { id },
      //   });
      //   return updatedRecord;
    } catch (error) {
      console.error("Error updating record:", error);
      throw new Error("Failed to update record");
    }
  }

  createRecodForTask = async (productName: string, bankName: string) => {
    try {
      const getResult: any = await reconRecordDetails.create({
        productName,
        bankName,
        taskName: `${productName}_${bankName}_${istTimestamp.split(" ")[0]}`,
        timeTable: [
          {
            timeStamp: istTimestamp, // Current timestamp in IST
            reconStatus: "initial",
            note: "create new transaction details",
          },
        ],
        reconStatus: "initial",
        startTime: istTimestamp,
        documentLength: length,
      });
    } catch (error: any) {
      return { status: "error", message: error.message };
    }
  };

  private parseTrxnDate(dateStr: string): number {
    if (!dateStr || typeof dateStr !== "string") return Number.POSITIVE_INFINITY;
    const [datePart, timePart = "00:00:00"] = dateStr.trim().split(" ");
    const [day, month, year] = datePart.split("/").map(Number);
    const [hours = 0, minutes = 0, seconds = 0] = timePart.split(":").map(Number);
    if (!day || !month || !year) return Number.POSITIVE_INFINITY;
    return new Date(year, month - 1, day, hours, minutes, seconds).getTime();
  }

  /**
   * One representative per merchant-sub-biller, taken from the transactions
   * currently on the task. An older saved representative is not kept once
   * that transaction is no longer in the list.
   */
  settlementFromTransactions = (
    transactions: any[],
    productName?: string,
    fallbackSettlement?: any
  ) => {
    const result: any = {};
    const fallbackFields = [
      "settlementTat",
      "fundingBank",
      "beneficiaryCode",
      "cutOffTime",
      "allowsWeekendSettlement",
      "isHoliday",
      "weekEndDay",
      "acquirerSettlementMode",
      "merchantSettlementMode",
      "splitFundingByVendorId",
      "vendorFundingProductPreferences",
      "finalSettlementDate",
      "subBillerName",
      "merchantLegalName",
      "merchantDbId",
      "subBillerDbId",
    ];

    for (const txn of transactions || []) {
      if (!txn?.trxn_date || txn.cp_merchant_id == null || txn.subbiller_id == null) {
        continue;
      }
      const key = buildMerchantSubVendorTaskKey(txn, productName);
      const current = result[key];
      if (
        !current ||
        this.parseTrxnDate(txn.trxn_date) < this.parseTrxnDate(current.trxn_date)
      ) {
        result[key] = { ...txn };
      }
    }

    for (const key of Object.keys(result)) {
      const previous = fallbackSettlement?.[key];
      if (!previous) continue;
      const chosen = result[key];
      for (const field of fallbackFields) {
        if (chosen[field] == null || chosen[field] === "") {
          chosen[field] = previous[field];
        }
      }
    }

    return result;
  };

  mergeByEarliestTransactionDate = (...objects: any) => {
    const result: any = {};

    for (const obj of objects) {
      for (const key in obj) {
        if (!result[key]) {
          result[key] = obj[key];
        } else {
          const existingDate = parseCustomDate(result[key].trxn_date);
          const newDate = parseCustomDate(obj[key].trxn_date);

          if (newDate < existingDate) {
            result[key] = obj[key];
          }
        }
      }
    }
    function parseCustomDate(dateStr: string): Date {
      const [datePart, timePart] = dateStr.split(' ');
      const [day, month, year] = datePart.split('/').map(Number);
      const [hours, minutes, seconds] = timePart.split(':').map(Number);
      return new Date(year, month - 1, day, hours, minutes, seconds);
    }

    return result;
  }

  checkIfAlreadyExists = async (
    productName: string,
    bankName: string,
    transactionCount: number,
    merchantOnboardingDetails: any,
    aquirerOnboardingDetails: any,
    newTransaction: any,
    newMerchantSettlement: any,
    isRefundOrCharge: boolean = false
  ) => {
    try {
      const redis = new AzureRedis();
      const backlogCards: any[] = await reconRecordDetails.findAll({
        where: {
          productName,
          bankName,
          reconStatus: "BACKLOG",
          isRefundOrCharge: isRefundOrCharge,
        },
        order: [["id", "ASC"]],
        raw: true,
      });
      if (!backlogCards.length) return { check: false };

      const TRANSACTION_CREATE_VOLUME = Number(
        process.env.TRANSACTION_CREATE_VOLUME || 0
      );

      // Append to the first BACKLOG card that still has room.
      // A locked card is already being written. Stop this run.
      // Do not write the next card, and do not create a new card.
      for (const getRecord of backlogCards) {
        const getTaskStatus: any = await redis.setRedisKeyForTaskProcess(getRecord.taskId)
        if (!getTaskStatus?.status) {
          return { check: false, busy: true };
        }

        try {
        if (
          TRANSACTION_CREATE_VOLUME > 0 &&
          Number(getRecord.documentLength || 0) + Number(newTransaction?.length || 0) >
            TRANSACTION_CREATE_VOLUME
        ) {
          await redis.deleteKeyFromRedis(`task-updating-${getRecord.taskId}`);
          continue;
        }

        const getTempTrans: any = await temporaryTransactionDetails.findOne({
          where: {
            id: getRecord.temporaryTransactionDetailsId,
          },
          raw: true,
        });
        if (!getTempTrans) {
          await redis.deleteKeyFromRedis(`task-updating-${getRecord.taskId}`)
          continue;
        }

        const existingTransactions = await transactionUnCompressed(
          getTempTrans.transactionDetails
        );
        const mergedTransactions = this.mergeTransactionsByRef(
          existingTransactions,
          newTransaction
        );

        if (
          TRANSACTION_CREATE_VOLUME > 0 &&
          mergedTransactions.length > TRANSACTION_CREATE_VOLUME
        ) {
          await redis.deleteKeyFromRedis(`task-updating-${getRecord.taskId}`);
          continue;
        }

        const getResultMer =
          await merchantAndSubBiller.checkMerchantAndSubForTaskUpdating(
            merchantOnboardingDetails,
            getTempTrans.merchantOnboardingDetails
          );
        const getResultAcq = await acquirerCheck.checkAcquirerTaskUpdating(
          aquirerOnboardingDetails,
          getTempTrans.aquirerOnboardingDetails
        );

        const pricingChanged =
          !getResultMer?.checkIsFalse || !getResultAcq?.checkIsFalse;

        await reconRecordDetails.update(
          { documentLength: mergedTransactions.length },
          { where: { id: getRecord.id } }
        );

        const groupedTransactions = this.settlementFromTransactions(
          mergedTransactions,
          productName,
          {
            ...(getRecord.merchantSettlement || {}),
            ...(newMerchantSettlement || {}),
          }
        );

        if (getRecord.redisId) {
          await redis.deleteKeyFromRedis(getRecord.redisId);
        }

        return {
          check: true,
          pricingChanged,
          documentLength: mergedTransactions.length,
          merchantOnboardingDetails: getResultMer?.mergedData || merchantOnboardingDetails,
          aquirerOnboardingDetails: getResultAcq?.mergedData || aquirerOnboardingDetails,
          transaction: mergedTransactions,
          taskId: getRecord.taskId,
          id: getRecord.id,
          merchantCount: pricingChanged
            ? new Set(
                mergedTransactions.map((t: any) => t.cp_merchant_id)
              ).size
            : getResultMer.merchantCount,
          totalAmount: parseFloat(getRecord.totalAmount),
          temporaryTransactionDetailsId:
            getRecord.temporaryTransactionDetailsId,
          groupedTransactions,
        };
        } catch (cardError) {
          await redis.deleteKeyFromRedis(`task-updating-${getRecord.taskId}`);
          throw cardError;
        }
      }
      return { check: false };
    } catch (error) {
      throw error;
    }
  };
}

const record = new Record();

export default record;
