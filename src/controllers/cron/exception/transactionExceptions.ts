import camsClientDB from "../../../database/camsClientPG";
import disputesTransactions from "../../../database/models/disputesTransactions";
import reconRecordDetails from "../../../database/models/reconRecordDetails";
import temporaryTransactionDetails from "../../../database/models/temporaryTransactionDetails";
import ExceptionTaskLogs from "../../../database/models/exceptionTaskLogs";
import {
  generateRedisId,
  transactionCompressed,
} from "../../../helpers/generalHelper";
import AzureRedis from "../../../services/redis";
import reconFileUpload from "../../../database/models/reconFileUpload";
import { Client } from "pg";
import pgDatabaseForReport from "../../../database/pgDatabaseForReport";
import record from "../../utils/reconRecord";
import { sequelize } from "../../../database/database";
import { createTempClientConfig } from "../../../helpers/dbConnectionHelper";
class ExceptionHandling {
  constructor() {}
  
  transactionExceptions = async (req: any, res: any) => {
    const redis = new AzureRedis();
    const lockKey = 'transactionExceptions';
    const sharedLockKey = 'exceptionProcessing'; // Shared lock for both APIs
    
    try {
      // Check shared lock first - prevents both APIs from running simultaneously
      const getSharedLockResult = await redis.setRedisKeyForTaskProcess(sharedLockKey);
      if (!getSharedLockResult?.status) {
        return res.json({
          stats: false,
          success: false,
          message: "Exception processing is already initiated and running. Please wait until the current process completes before triggering again.",
        });
      }

      // Check if this specific API is already running
      const getRedisResult = await redis.setRedisKeyForTaskProcess(lockKey);
      if (!getRedisResult?.status) {
        // Release shared lock if this specific API is already running
        await redis.deleteKeyFromRedis(`task-updating-${sharedLockKey}`);
        return res.json({
          stats: false,
          success: false,
          message: "Transaction exceptions processing is already initiated and running. Please wait until the current process completes before triggering again.",
        });
      }

      const { to, from } = req.body;
      const getResult = await this.main();
      
      // Delete both locks after successful processing
      await redis.deleteKeyFromRedis(`task-updating-${lockKey}`);
      await redis.deleteKeyFromRedis(`task-updating-${sharedLockKey}`);
      
      res.json(getResult);
    } catch (error: any) {
      console.log(error);
      // Delete both locks on error
      await redis.deleteKeyFromRedis(`task-updating-${lockKey}`);
      await redis.deleteKeyFromRedis(`task-updating-${sharedLockKey}`);
      res.status(500).json({
        success: false,
        message: error.message || 'Error processing transaction exceptions',
        error: error
      });
    }
  }

  transactionExceptionsByAcquirerAndProduct = async (req: any, res: any) => {
    const redis = new AzureRedis();
    const lockKey = 'transactionExceptionsByAcquirerAndProduct';
    const sharedLockKey = 'exceptionProcessing'; // Shared lock for both APIs
    
    try {
      // Check shared lock first - prevents both APIs from running simultaneously
      const getSharedLockResult = await redis.setRedisKeyForTaskProcess(sharedLockKey);
      if (!getSharedLockResult?.status) {
        return res.json({
          stats: false,
          success: false,
          message: "Exception processing is already initiated and running. Please wait until the current process completes before triggering again.",
        });
      }

      // Check if this specific API is already running
      const getRedisResult = await redis.setRedisKeyForTaskProcess(lockKey);
      if (!getRedisResult?.status) {
        // Release shared lock if this specific API is already running
        await redis.deleteKeyFromRedis(`task-updating-${sharedLockKey}`);
        return res.json({
          stats: false,
          success: false,
          message: "Transaction exceptions processing by acquirer and product is already initiated and running. Please wait until the current process completes before triggering again.",
        });
      }

      const { acquirerName, productName } = req.body;
      
      if (!acquirerName || !productName) {
        // Delete both locks if validation fails
        await redis.deleteKeyFromRedis(`task-updating-${lockKey}`);
        await redis.deleteKeyFromRedis(`task-updating-${sharedLockKey}`);
        return res.status(400).json({
          success: false,
          message: "acquirerName and productName are required",
        });
      }

      const getResult = await this.mainByAcquirerAndProduct(acquirerName, productName);
      
      // Delete both locks after successful processing
      await redis.deleteKeyFromRedis(`task-updating-${lockKey}`);
      await redis.deleteKeyFromRedis(`task-updating-${sharedLockKey}`);
      
      res.json(getResult);
    } catch (error: any) {
      console.log(error);
      // Delete both locks on error
      await redis.deleteKeyFromRedis(`task-updating-${lockKey}`);
      await redis.deleteKeyFromRedis(`task-updating-${sharedLockKey}`);
      res.status(500).json({
        success: false,
        message: error.message || 'Error processing transaction exceptions by acquirer and product',
        error: error
      });
    }
  }

  getStatusFailedGroupedByAcquirerAndProduct = async (req: any, res: any) => {
    try {
      const getStatusFailedDis: any = await disputesTransactions.findAll({
        where: { status: "STATUS FAILED" },
        attributes: ['acquirerName', 'productName'],
        raw: true,
      });

      if (getStatusFailedDis.length == 0) {
        return res.json({
          success: true,
          data: [],
          message: "No STATUS FAILED transactions found.",
        });
      }

      // Group by acquirer and product, and count transactions
      const groupedData: any = {};
      getStatusFailedDis.forEach((item: any) => {
        const key = `${item.acquirerName || 'N/A'}-${item.productName || 'N/A'}`;
        if (!groupedData[key]) {
          groupedData[key] = {
            acquirerName: item.acquirerName || 'N/A',
            productName: item.productName || 'N/A',
            transactionCount: 0,
          };
        }
        groupedData[key].transactionCount += 1;
      });

      // Convert to array and sort by transaction count (descending)
      const result = Object.values(groupedData).sort((a: any, b: any) => 
        b.transactionCount - a.transactionCount
      );

      return res.json({
        success: true,
        data: result,
        totalGroups: result.length,
        totalTransactions: getStatusFailedDis.length,
      });
    } catch (error: any) {
      console.log(error);
      res.status(500).json({
        success: false,
        message: error.message || 'Error fetching grouped status failed transactions',
        error: error
      });
    }
  }

  main = async () => {
    try {
     

      const getStatusFailedDis: any = await disputesTransactions.findAll({
        where: { status: "STATUS FAILED" },
        raw: true,
      });
      if (getStatusFailedDis.length == 0)
        return {
          stats: true,
          message: "there have no STATUS FAILED transactions .",
        };
      // console.log(getStatusFailedDis,"getStatusFailedDis")
      let getAllReconId = [
        ...getStatusFailedDis.map((record: any) => record.reconRecordDetailsId),
      ];
      let getDataBaseDetails = Array.from(
        new Map(
          getStatusFailedDis.map((DB: any) => [
            `${DB.databaseName}-${DB.schemaName}-${DB.tableName}`, // Unique key
            {
              databaseName: DB.databaseName,
              schemaName: DB.schemaName,
              tableName: DB.tableName,
            },
          ])
        ).values()
      );

      getAllReconId = getAllReconId.filter(
        (task, index) => getAllReconId.indexOf(task) == index
      );
      const getCamsPayRefNo = [
        ...getStatusFailedDis.map(
          (task: any) => task.transaction.camspay_ref_no
        ),
      ];
      //    const getCamsStatsChange :any = await this.getExceptionDB(getCamsPayRefNo);

      const getCamsStatsChange: any = await this.dbConnectDynamic(
        getCamsPayRefNo,
        getDataBaseDetails
      );
      if (getCamsStatsChange.length == 0) return;
      const processRecords: any = {};

      for (const recordId of getAllReconId) {
        for (const item of getStatusFailedDis) {
          if (
            recordId === item.reconRecordDetailsId &&
            getCamsStatsChange.includes(item.transaction.camspay_ref_no)
          ) {
            // Use strict equality (===) for better accuracy
            const key = `${item.merchantId}-${item.subBillerId}`;
            item.transaction.trxn_status = "CAPTURED";
            // Initialize processRecords[recordId] if not already present
            if (!processRecords[recordId]) {
              processRecords[recordId] = {
                parentRecord: recordId,
                transaction: [item.transaction],
                merchantDetails: [key],
                totalAmount: Number(item.transaction.amount),
              };
            } else {
              processRecords[recordId].transaction.push(item.transaction);
              processRecords[recordId].totalAmount += Number(
                item.transaction.amount
              );
              if (!processRecords[recordId].merchantDetails.includes(key)) {
                processRecords[recordId].merchantDetails.push(key);
              }
            }
          }
        }
      }
      for (const key in processRecords) {
        if (processRecords.hasOwnProperty(key)) {
          const getResult = await this.createReconTask(processRecords[key]);
        }
      }
      return {
        stats: true,
        message: "Exception processing completed successfully.",
        processedRecordsCount: Object.keys(processRecords).length,
      };
    } catch (error) {
      console.log(error);
      throw error;
    }
  };

  mainByAcquirerAndProduct = async (acquirerName: string, productName: string) => {
    try {
      console.log("calling ..");
      
      // Filter disputes by acquirer and product
      const getStatusFailedDis: any = await disputesTransactions.findAll({
        where: { 
          status: "STATUS FAILED",
          acquirerName: acquirerName,
          productName: productName
        },
        raw: true,
      });
      
      if (getStatusFailedDis.length == 0)
        return {
          stats: true,
          message: `No STATUS FAILED transactions found for acquirer: ${acquirerName} and product: ${productName}.`,
        };

      let getAllReconId = [
        ...getStatusFailedDis.map((record: any) => record.reconRecordDetailsId),
      ];
      let getDataBaseDetails = Array.from(
        new Map(
          getStatusFailedDis.map((DB: any) => [
            `${DB.databaseName}-${DB.schemaName}-${DB.tableName}`, // Unique key
            {
              databaseName: DB.databaseName,
              schemaName: DB.schemaName,
              tableName: DB.tableName,
            },
          ])
        ).values()
      );

      getAllReconId = getAllReconId.filter(
        (task, index) => getAllReconId.indexOf(task) == index
      );
      const getCamsPayRefNo = [
        ...getStatusFailedDis.map(
          (task: any) => task.transaction.camspay_ref_no
        ),
      ];

      const getCamsStatsChange: any = await this.dbConnectDynamic(
        getCamsPayRefNo,
        getDataBaseDetails
      );
      if (getCamsStatsChange.length == 0) {
        return {
          stats: true,
          message: "No transactions with status changed to CAPTURED found.",
        };
      }
      const processRecords: any = {};

      for (const recordId of getAllReconId) {
        for (const item of getStatusFailedDis) {
          if (
            recordId === item.reconRecordDetailsId &&
            getCamsStatsChange.includes(item.transaction.camspay_ref_no)
          ) {
            // Use strict equality (===) for better accuracy
            const key = `${item.merchantId}-${item.subBillerId}`;
            item.transaction.trxn_status = "CAPTURED";
            // Initialize processRecords[recordId] if not already present
            if (!processRecords[recordId]) {
              processRecords[recordId] = {
                parentRecord: recordId,
                transaction: [item.transaction],
                merchantDetails: [key],
                totalAmount: Number(item.transaction.amount),
              };
            } else {
              processRecords[recordId].transaction.push(item.transaction);
              processRecords[recordId].totalAmount += Number(
                item.transaction.amount
              );
              if (!processRecords[recordId].merchantDetails.includes(key)) {
                processRecords[recordId].merchantDetails.push(key);
              }
            }
          }
        }
      }
      for (const key in processRecords) {
        if (processRecords.hasOwnProperty(key)) {
          const getResult = await this.createReconTask(processRecords[key]);
        }
      }
      return {
        stats: true,
        message: `Exception processing completed successfully for acquirer: ${acquirerName} and product: ${productName}.`,
        processedRecordsCount: Object.keys(processRecords).length,
        acquirerName: acquirerName,
        productName: productName,
      };
    } catch (error) {
      console.log(error);
      throw error;
    }
  };
  
  getExceptionDB = async (
    client: any,
    schema: string,
    table: string,
    camspayRefNos: any
  ) => {
    try {
    // console.log({camspayRefNos,schema,table});
    
      if (camspayRefNos.length === 0) {
        console.log("No reference numbers or transaction statuses provided.");
        return;
      }
      let query = `
        SELECT 
           camspay_ref_no,trxn_status
        FROM ${schema}."${table}"
        WHERE camspay_ref_no IN (${camspayRefNos
          .map((_: any, i: any) => `$${i + 1}`)
          .join(", ")}) 
        AND trxn_status = 'CAPTURED'
    `;

      const transactions = await client.query(query, camspayRefNos);
      console.log(transactions.rows, " AND trxn_status = 'CAPTURED' ..");
      if (transactions.rows.length == 0) return [];
      return [...transactions.rows.map((task: any) => task.camspay_ref_no)];
    } catch (error) {
      console.error("Error fetching transactions:", error);
    }
  };

  dbConnectDynamic = async (getCamsPayRefNo: any, dbDetails: any) => {
    try {
      const rawDataConfig: any = process.env.rawDataConfig || "[]";

      let dbConfigs = JSON.parse(rawDataConfig);
        const getRawDataConfigWithStatus = (
        dataArray: {
          databaseName: string;
          schemaName: string;
          tableName: string;
        }[]
      ) => {
        return dbConfigs.map((config: any) => ({
          ...config,
          exists: dataArray.some(
            (data) => {
              // Trim the partition suffix from the table name
               let trimmedTableName  = ''
              if(process.env.MODE !== 'DEV')
              trimmedTableName = data.tableName.slice(0, -7);
        else  trimmedTableName  = data.tableName
              return (
                data.databaseName === config.database &&
                data.schemaName === config.schema &&
                trimmedTableName === config.table
              );
            }
          ),
        }));
      };

      // Update dbConfigs with existence status
      dbConfigs = getRawDataConfigWithStatus(dbDetails);

      const getAllData: any[] = [];

      // Create an array of promises for parallel execution
      const dbPromises = dbConfigs.map(async (config: any) => {
        if (config.exists) {
          // Use centralized helper for consistent connection handling (imported at top)
          
          const clientConfig = createTempClientConfig(config, 10000);
          const client = new Client(clientConfig);;

          try {
            await client.connect();
            const getData: any = await this.getExceptionDB(
              client,
              config.schema,
              config.table,
              getCamsPayRefNo
            );
            getAllData.push(...getData);
          } catch (dbError: any) {
            console.error(
              `Database connection/query error for ${config.database}:`,
              dbError
            );
          } finally {
            await client.end();
          }
        }
      });

      // Wait for all promises to complete
      await Promise.all(dbPromises);

      console.log(getAllData, "getAllData ....");

      return getAllData;
    } catch (error) {
      console.error("Error in dbConnectDynamic:", error);
      return [];
    }
  };

  createReconTask = async (recordData: any) => {
    const rollback = await sequelize.transaction();
    let getId: any;
    try {
      let getRecord = await reconRecordDetails.findOne({
        where: {
          taskId: recordData.parentRecord,
        },
        raw: true,
      });

      if (!getRecord)
        return { status: false, message: "there have no record found ." };
      const getTransactionDetails: any =
        await temporaryTransactionDetails.findOne({
          attributes: [
            "aquirerOnboardingDetails",
            "merchantOnboardingDetails",
            "id",
          ],
          where: { id: getRecord.temporaryTransactionDetailsId },
          raw: true,
        });
      const merchantAndSub = [
        ...recordData.merchantDetails.filter(
          (task: any, index: any) =>
            recordData.merchantDetails.indexOf(task) == index
        ),
      ];

      // if two way conversion reason is not null then set the recon run type to true
      // if we convert to three way to two so we need to create the task for three way not two way again exception through
      if(getRecord.twoWayConversionReason !== null) {
        if(!getRecord.reconRunType) 
          getRecord.reconRunType = true;
      }

      const getResult: any = await record.createRecord(
        getRecord.reconRunType,
        getRecord.productName,
        getRecord.bankName,
        recordData.transaction.length
      );
      // store the id for update the status as failed if any problem case when create task
      getId = getResult.id;
      const parentSettlement = getRecord.merchantSettlement || {};
      const settlementFromTask = record.settlementFromTransactions(
        recordData.transaction,
        getRecord.productName,
        parentSettlement
      );
      const merchantOnboardingDetails: any =
        Object.keys(settlementFromTask).length > 0
          ? settlementFromTask
          : {};
      if (Object.keys(merchantOnboardingDetails).length === 0) {
        for (const key of Object.keys(parentSettlement)) {
          if (
            merchantAndSub.includes(key) ||
            merchantAndSub.some((ms: string) => key.startsWith(`${ms}-`))
          ) {
            merchantOnboardingDetails[key] = parentSettlement[key];
          }
        }
      }
      const onboardingList = Array.isArray(
        getTransactionDetails?.merchantOnboardingDetails
      )
        ? getTransactionDetails.merchantOnboardingDetails
        : [];
      const getMerchantOn: any[] = [];
      const seenOnboarding = new Set<string>();
      for (const entry of Object.values(merchantOnboardingDetails) as any[]) {
        const matchKey = `${entry?.cp_merchant_id}-${entry?.subbiller_id}`;
        if (!entry?.cp_merchant_id || seenOnboarding.has(matchKey)) continue;
        seenOnboarding.add(matchKey);
        getMerchantOn.push(
          ...onboardingList.filter(
            (task: any) =>
              String(task.merchantId) === String(entry.cp_merchant_id) &&
              String(task.subBillerId) === String(entry.subbiller_id)
          )
        );
      }
      if (getRecord && getResult) {
        const data: any = {};
        const uniqueMerchants = new Set(
          Object.values(merchantOnboardingDetails).map(
            (entry: any) => entry.cp_merchant_id
          )
        );

        const getMerchantOnboardingDetails = [];
        data.product_name = getRecord.productName;
        data.bankName = getRecord.bankName;
        data.transactionDetails = await transactionCompressed(
          recordData.transaction
        );
        data.settlement_Type = getRecord.reconType;
        data.merchantOnboardingDetails = getMerchantOn;
        data.aquirerOnboardingDetails =
          getTransactionDetails.aquirerOnboardingDetails;
        // data.merchantCount = Object.keys(groupedTransactions).length;
        data.merchantCount = uniqueMerchants.size;
        data.totalAmount = recordData.totalAmount;
        const getResultTransactionDetails: any =
          await temporaryTransactionDetails.create(data);

        await record.updateRecordAfterCheckMerchantAndSub(
          getResult.id,
          getResultTransactionDetails.id,
          data.merchantCount
        );

        const redisId = await generateRedisId(data.bankName, data.product_name);

        const redis = new AzureRedis();

        try {
          data.transactionDetails = recordData.transaction;
          const getRedisResult = await redis.storageFileRedis(
            JSON.stringify(data, null, 2),
            redisId
          );
        } catch (error) {
          console.log(error);
        } finally {
          data.transactionDetails = null;
        }

        await record.updateRecordAfterUploadToRedis(
          getResult.id,
          redisId,
          data.settlement_Type,
          data.merchantCount,
          merchantOnboardingDetails,
          getRecord.reconRunType,
          data.totalAmount
        );

        await reconRecordDetails.update(
          {
            redisId,
            merchantCount: data.merchantCount,
            merchantSettlement: merchantOnboardingDetails,
            totalAmount: data.totalAmount,
            excessCount: 0,
            excessDisputedAmount: 0,
            excessAmount: 0,
            excessDisputedCount: 0,
            reconStatus: "BACKLOG",
            runBy: getRecord.runBy,
            // transactionType: getRecord.transactionType,
            // twoWayConversionReason: getRecord.twoWayConversionReason,
          },
          { where: { id: getResult.id }, transaction: rollback } // Update condition
        );
        const getFileResult = await this.duplicateFileUpload(
          getRecord.taskId,
          getResult.taskId
        );

        try {
          const camspayRefNos = recordData.transaction.map(
            (task: any) => task.camspay_ref_no
          );
          await pgDatabaseForReport.query("BEGIN");

          const result = await this.transactionUpdateAndRecordCreate(
            pgDatabaseForReport,
            camspayRefNos,
            getRecord.taskId
          );

          if (!result.success) {
            await this.reconStatusFailed(getResult.id);
            await pgDatabaseForReport.query("ROLLBACK");
            await rollback.rollback();
            throw new Error("Transaction update failed");
          }
          const disputeResult = await this.disputeUpdateStatus(
            camspayRefNos,
            rollback
          );

          if (!disputeResult.success) {
            await this.reconStatusFailed(getResult.id);
            await pgDatabaseForReport.query("ROLLBACK");
            await rollback.rollback();
            throw new Error("Dispute update failed");
          }

          // Insert task log
          await ExceptionTaskLogs.create(
            {
              taskId: getResult.taskId,
              totalAmount: data.totalAmount,
              transactionCount: camspayRefNos.length,
            },
            { transaction: rollback }
          );

          await pgDatabaseForReport.query("COMMIT");
          await rollback.commit();
          console.log(`Updated ${result.updatedCount} transactions`);
        } catch (error) {
          await this.reconStatusFailed(getResult.id);
          await pgDatabaseForReport.query("ROLLBACK");
          await rollback.rollback();
          console.error("Error during transaction update:", error);
        }
      }
    } catch (error) {
      console.log(error);
      if (getId) await this.reconStatusFailed(getId);
      await pgDatabaseForReport.query("ROLLBACK");
      await rollback.rollback();
      throw error;
    }
  };

  // duplicateFileUpload = async (existingTaskId: string, newTaskId: string) => {
  //   try {
  //     // Find the existing file entry
  //     const existingFile = await reconFileUpload.findOne({
  //       where: { taskId: existingTaskId },
  //     });

  //     if (!existingFile) {
  //       console.log(`No file found for taskId: ${existingTaskId}`);
  //       return;
  //     }

  //     // Create a new file entry with the new taskId
  //     // const newFile = await reconFileUpload.create({
  //     //     ...existingFile.get(), // Copy all existing properties
  //     //     taskId: newTaskId,     // Assign new taskId
  //     //     createdAt: new Date(), // Reset timestamps
  //     //     updatedAt: new Date()
  //     // });

  //     // console.log(`File duplicated from task ${existingTaskId} to ${newTaskId}`, newFile);
  //     const fileData = existingFile.get({ plain: true });
  //     delete fileData.id; // Remove the id so a new one will be generated

  //     // Update the taskId and timestamps for the new record
  //     fileData.taskId = newTaskId;
  //     fileData.createdAt = new Date();
  //     fileData.updatedAt = new Date();

  //     // Insert the new record
  //     const newFile = await reconFileUpload.create(fileData);

  //     return newFile;
  //   } catch (error) {
  //     console.error("Error duplicating file:", error);
  //     throw error;
  //   }
  // };
  

  duplicateFileUpload = async (existingTaskId: string, newTaskId: string) => {
    try {
      // Find all existing file entries for the task
      const existingFiles = await reconFileUpload.findAll({
        where: { taskId: existingTaskId },
      });

      if (!existingFiles || existingFiles.length === 0) {
        console.log(`No files found for taskId: ${existingTaskId}`);
        return [];
      }

      // Create new file entries for each existing file
      const newFiles = [];
      for (const existingFile of existingFiles) {
        const fileData = existingFile.get({ plain: true });
        delete fileData.id; // Remove the id so a new one will be generated

        // Update the taskId and timestamps for the new record
        fileData.taskId = newTaskId;
        fileData.createdAt = new Date();
        fileData.updatedAt = new Date();

        // Insert the new record
        const newFile = await reconFileUpload.create(fileData);
        newFiles.push(newFile);
      }

      console.log(`Duplicated ${newFiles.length} file(s) from task ${existingTaskId} to ${newTaskId}`);
      return newFiles;
    } catch (error) {
      console.error("Error duplicating files:", error);
      throw error;
    }
  };
  transactionUpdateAndRecordCreate = async (
    pgDatabaseForReport: any,
    camspayRefNos: any[],
    reconId: string
  ): Promise<{ success: boolean; updatedCount: number }> => {
    try {
      // If no camspay_ref_no present, skip the query
      if (!camspayRefNos.length) {
        return { success: true, updatedCount: 0 };
      }

      const placeholders = camspayRefNos
        .map((_, index) => `$${index + 1}`)
        .join(", ");

      const result = await pgDatabaseForReport.query(
        `
        UPDATE reportschema."reportTransactionsNonDirect"
        SET trxn_status = 'CAPTURED'
        WHERE camspay_ref_no IN (${placeholders})
      `,
        camspayRefNos
      );

      return {
        success: true,
        updatedCount: result.rowCount || 0,
      };
    } catch (error) {
      return {
        success: false,
        updatedCount: 0,
      };
    }
  };

  disputeUpdateStatus = async (
    camspay_ref_no: string[],
    rollback: any
  ): Promise<{ success: boolean; updatedCount: number }> => {
    try {
      const [updatedCount] = await disputesTransactions.update(
        { status: "EXCEPTION CLEAR" },
        {
          where: {
            transactionUniqueId: camspay_ref_no,
          },
          transaction: rollback,
        }
      );

      return { success: true, updatedCount };
    } catch (error) {
      console.error("Dispute status update failed:", error);
      return { success: false, updatedCount: 0 };
    }
  };

  reconStatusFailed = async (id: any) => {
    try {
      await reconRecordDetails.update(
        {
          reconStatus: "EXCEPTION FAILED",
        },
        { where: { id } } // Update condition
      );
    } catch (error) {
      console.log(error);

      throw error;
    }
  };
}

const exceptionHandling = new ExceptionHandling();

export default exceptionHandling;
