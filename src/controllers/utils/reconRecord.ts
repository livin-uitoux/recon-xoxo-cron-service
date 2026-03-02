import { temporaryTransactionDetails } from "../../database/models";
import reconRecordDetails from "../../database/models/reconRecordDetails";
import moment from "moment-timezone";
import merchantAndSubBiller from "./merchantAndSubbiller";
import acquirerCheck from "./acquirerCheck";
import { transactionUnCompressed } from "../../helpers/generalHelper"
import AzureRedis from "../../services/redis";
const istTimestamp = moment
  .utc()
  .tz("Asia/Kolkata")
  .format("YYYY-MM-DD hh:mm A");

class Record {
  constructor() { }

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
      // taskName: ` ${reconType == true ? '3W' : '2W'}_${productName}_${bankName}_${istTimestamp.split(' ')[0]}_${istTimestamp.split(' ')[1]}_${istTimestamp.split(' ')[2]}`,
      taskName: ` ${reconType == true ? "3W" : "2W"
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
      // taskName: ` ${reconType == true ? '3W' : '2W'}_${productName}_${bankName}_${istTimestamp.split(' ')[0]}_${istTimestamp.split(' ')[1]}_${istTimestamp.split(' ')[2]}`,
      taskName: ` ${reconType == true ? "3W" : "2W"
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
      let getRecord = await reconRecordDetails.findOne({
        where: {
          productName,
          bankName,
          reconStatus: "BACKLOG",
          isRefundOrCharge: isRefundOrCharge,
        },
        order: [["createdAt", "DESC"]], // or "DESC" if you want the most recent
        raw: true,
      });
      if (getRecord) {
        const TRANSACTION_CREATE_VOLUME = Number(
          process.env.TRANSACTION_CREATE_VOLUME || 0
        );
        if (
          TRANSACTION_CREATE_VOLUME <
          getRecord.documentLength + transactionCount
        ) {

          return { check: false }
        }

        // here check the task there have update from some where if its , the current update will cancel  
        const getTaskStatus: any = await redis.setRedisKeyForTaskProcess(getRecord.taskId)
        if (!getTaskStatus?.status) {
          //  await redis.deleteKeyFromRedis(`task-updating-${getRecord.taskId}`)
          return { check: getTaskStatus.status };
        }

        const getTempTrans: any = await temporaryTransactionDetails.findOne({
          where: {
            id: getRecord.temporaryTransactionDetailsId,
          },
          raw: true,
        });
        if (!getTempTrans) {
          await redis.deleteKeyFromRedis(`task-updating-${getRecord.taskId}`)
          return { check: false }
        }
        // check the merchant pricing there have any new or edit
        const getResultMer =
          await merchantAndSubBiller.checkMerchantAndSubForTaskUpdating(
            merchantOnboardingDetails,
            getTempTrans.merchantOnboardingDetails
          );
        if (!getResultMer?.checkIsFalse) {
          await redis.deleteKeyFromRedis(`task-updating-${getRecord.taskId}`)
          return { check: getResultMer?.checkIsFalse };
        }
        // check the Acquirer pricing there have any new or edit
        const getResultAcq = await acquirerCheck.checkAcquirerTaskUpdating(
          aquirerOnboardingDetails,
          getTempTrans.aquirerOnboardingDetails
        );
        if (!getResultAcq?.checkIsFalse) {
          await redis.deleteKeyFromRedis(`task-updating-${getRecord.taskId}`)
          return { check: getResultAcq?.checkIsFalse };
        }

        const transaction = await transactionUnCompressed(getTempTrans.transactionDetails)



        await reconRecordDetails.update(
          {
            documentLength: getRecord.documentLength + transactionCount
          },
          { where: { id: getRecord.id } } // Update condition
        );

        const groupedTransactions = await this.mergeByEarliestTransactionDate(newMerchantSettlement, getRecord.merchantSettlement);

        await redis.deleteKeyFromRedis(getRecord.redisId)
        return {
          check: true,
          documentLength: getRecord.documentLength + transactionCount,
          merchantOnboardingDetails: getResultMer.mergedData,
          aquirerOnboardingDetails: getResultAcq.mergedData,
          transaction: [...transaction, ...newTransaction],
          taskId: getRecord.taskId,
          id: getRecord.id,
          merchantCount: getResultMer.merchantCount,
          totalAmount: parseFloat(getRecord.totalAmount),
          temporaryTransactionDetailsId: getRecord.temporaryTransactionDetailsId,
          groupedTransactions
        };
      } else return { check: false };
    } catch (error) {
      throw error;
    }
  };
}

const record = new Record();

export default record;
