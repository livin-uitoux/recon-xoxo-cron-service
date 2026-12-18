import acquirerCheck from "./acquirerCheck";
import merchantAndSubBiller from "./merchantAndSubbiller";
import client from "../../../database/pgDatabaseForMaster";
import record from "../../utils/reconRecord";
import temporaryTransactionDetails from "../../../database/models/temporaryTransactionDetails";
import {
  generateRedisId,
  transactionCompressed,
} from "../../../helpers/generalHelper";
import AzureRedis from "../../../services/redis";
import { updateCamsPayDetails } from "../../../helpers/generalHelper";

import errorLogs from "./errorStore";
import taskLogs from "./taskLogs";
import moment from "moment";

import reportTransaction from "../../utils/transactionReport";
import clientReport from "../../../database/pgDatabaseForReport";
const { Sequelize } = require("sequelize");
import { groupTransactionsBySettlementDateBeforeTask } from "../../../helpers/reconPricingCalculate";
import reconTaskCreateForNormal from '../../utils/taskCreate'
const cronTiming = Number(process.env.CRON_TIMING || 60);
const getTransactionCutOf: any = JSON.parse(
  process.env.TRANSACTION_CUT_OFF || ""
) || [" "];
const standSettlementTime: any = process.env.STAND_TIME;

class ReconTaskCreateTask {
  constructor() { }

  private async markTransactionsInProgress(
    transactionIds: string[],
    createdStart: any,
    createdEnd: any,
    productName: string,
    bankName: string
  ): Promise<boolean> {
    if (!transactionIds?.length || !createdStart || !createdEnd) return false;

    const result: any = await updateCamsPayDetails(
      transactionIds,
      "IN PROGRESS",
      createdStart,
      createdEnd
    );

    if (result?.error) {
      await errorLogs.storeError({
        message: `We could not update the transaction status to IN PROGRESS. Please try again later : ${result.details || result.error}`,
        productName,
        bankName,
      });
      console.error(
        "Error updating CamspayDB to IN PROGRESS:",
        result.details || result.error
      );
      return false;
    }

    return true;
  }

  private async revertTransactionsToQueue(
    transactionIds: string[],
    createdStart: any,
    createdEnd: any
  ): Promise<void> {
    if (!transactionIds?.length || !createdStart || !createdEnd) return;

    const result: any = await updateCamsPayDetails(
      transactionIds,
      "QUEUE",
      createdStart,
      createdEnd
    );

    if (result?.error) {
      console.error(
        "Failed to revert IN PROGRESS transactions to QUEUE:",
        result.details || result.error
      );
    }
  }

  taskCreateForManuel = async (req: any, res: any) => {
    try {
      const {
        acquirerName,
        productName,
        limit,
        merchantId,
        subBillerId
      } = req.body;

      const getResult = productName == 'UPI/OFFLINE' ? await this.createTask(
        acquirerName,
        productName,
        limit,
        'manuel',
        merchantId,
        subBillerId
      ) : await reconTaskCreateForNormal.createTask(
        acquirerName,
        productName,
        limit,
        'manuel',
        merchantId,
        subBillerId
      )

      if (getResult.success) {
        return res.json({
          success: getResult.success,
          message: getResult.message,
          getResult
        });
      }

      res.json(getResult);
    } catch (error: any) {
      console.log(error);
      res.status(500).json({
        success: false,
        message: error.message || 'Error creating manual task',
        error: error
      });
    }
  }

  async createTask(
    acquirerName: string,
    productName: string,
    limit: number,
    type: string,
    merchantId?: any,
    subBillerId?: any
  ) {
    try {
      const redis = new AzureRedis();
      let redisLockForManual =
        type == "manuel"
          ? `manuel-${merchantId[0]}-${subBillerId[0]}-${acquirerName}-${productName}`
          : "";

      if (type == "manuel") {
        const redis = new AzureRedis();
        const getRedisResult = await redis.checkIfLockedOrNot("cron");
        if (!getRedisResult?.status) return getRedisResult;
        const getData = await this.isWithinBufferBeforeNextTrigger(
          cronTiming,
          3
        );
        if (!getData)
          return {
            status: false,
            message: `The Cron Job is already being processed. Please wait until it completes.`,
          };

        const checkMerchantAndSub = await redis.setRedisKeyForTaskProcess(
          `${redisLockForManual}`
        );
        if (!checkMerchantAndSub.status)
          return {
            status: false,
            message: `Some user Already initiate the task creation for this merchant and sub `,
          };
      }
      // redeclare the variable for delete redis lock for manual task
      redisLockForManual =
        type == "manuel"
          ? `task-updating-manuel-${merchantId[0]}-${subBillerId[0]}-${acquirerName}-${productName}`
          : "";

      const startTime = Date.now(); // Capture start time
      // Fetch acquirer price details
      let getResult: any;

      await errorLogs.deleteAllErrorLogs();

      const getTaskLogId = await taskLogs.saveTaskLogStart(
        acquirerName,
        productName
      );
      try {
        getResult = await acquirerCheck.getTheAcquirerPriceDetails(
          acquirerName,
          productName
        );
      } catch (error: any) {
        await taskLogs.saveTaskLogEnd(
          getTaskLogId,
          null,
          null,
          null,
          "FAILED",
          null,
          error.message || ""
        );
        if (redisLockForManual && type == "manuel")
          await redis.deleteKeyFromRedis(redisLockForManual);
        console.error("Error fetching acquirer price details:", error);
        return {
          success: false,
          // message: "Failed to retrieve acquirer price details.",
          message:
            "We could not fetch acquirer price details at the moment. please try again later or contact support.",
        };
      }

      if (!getResult || getResult.status === "error") {
        await taskLogs.saveTaskLogEnd(
          getTaskLogId,
          null,
          null,
          null,
          "FAILED",
          null,
          getResult?.message || ""
        );
        if (redisLockForManual && type == "manuel")
          await redis.deleteKeyFromRedis(redisLockForManual);
        return {
          success: false,
          // message: getResult?.message || "Invalid acquirer price details .",
          message:
            getResult?.message ||
            "The acquirer price details provided are invalid. please verify and try again.",
        };
      }

      // Fetch transaction data from database
      let getCampsData;
      let addOnce = false;
      let oneOnceSuccess = false;
      let batchSize: number =
        Number(process.env.TRANSACTION_CREATE_VOLUME) || 0;
      let loopCount = 1;
      let index = 0;
      let messageError: any = {};
      let createdStart: any;
      let createdEnd: any;
      let vendorGapSummary = "";
      try {
        try {
          const vendorGapAudit =
            await reportTransaction.auditQueueVendorIdGapsForTaskCreate(
              productName,
              acquirerName,
              getResult.vendorId,
              type === "cron" ? "cron" : "manuel",
              type === "manuel" ? merchantId : undefined,
              type === "manuel" ? subBillerId : undefined,
              getResult.getAtomBank
            );
          vendorGapSummary = vendorGapAudit.summary;
          for (const gap of vendorGapAudit.gaps) {
            await errorLogs.storeError({
              message: gap.message,
              productName,
              bankName: acquirerName,
              merchantCode: gap.merchantId,
              subBillerCode: gap.subBillerId,
            });
          }
        } catch (vendorGapErr: any) {
          const vendorAuditMsg =
            vendorGapErr?.message ?? String(vendorGapErr ?? "Unknown error");
          console.warn("Vendor ID gap audit failed:", vendorAuditMsg);
          await errorLogs.storeError({
            message: `Vendor ID gap check could not be completed during task create: ${vendorAuditMsg}`,
            productName,
            bankName: acquirerName,
          });
        }

        while (index < loopCount) {
          try {
            const getData: any =
              type == "cron"
                ? await reportTransaction.getCampsData(
                  batchSize,
                  acquirerName,
                  productName,
                  limit,
                  getResult.vendorId,
                  getResult.getAtomBank,
                  getResult.columnName
                )
                : await reportTransaction.getCampsDataForManuelTask(
                  batchSize,
                  acquirerName,
                  productName,
                  limit,
                  merchantId,
                  subBillerId,
                  getResult.vendorId,
                  getResult.getAtomBank,
                  getResult.columnName
                );
            if (getData.totalCount && !addOnce) {
              loopCount = Math.ceil(getData.totalCount / batchSize); // 10 batches
              addOnce = true;
            }

            if (getData.createdStart) createdStart = getData.createdStart;
            if (getData.createdEnd) createdEnd = getData.createdEnd;

            getCampsData = getData.rows;
            getData.rows = [];
          } catch (error: any) {
            await taskLogs.saveTaskLogEnd(
              getTaskLogId,
              null,
              null,
              null,
              "FAILED",
              null,
              error.message || ""
            );

            console.error("Database query error:", error);
            // return { success: false, message: "Database query failed." };
            messageError = {
              success: false,
              // message: "Database query failed.",
              message:
                "We encountered an issue while retrieving transaction data. please try again later.",
            };
            if (redisLockForManual && type == "manuel")
              await redis.deleteKeyFromRedis(redisLockForManual);
            break;
          }

          if (!getCampsData || getCampsData.length === 0) {
            const noMatchMessage = vendorGapSummary
              ? `No matching data found for the provided ${acquirerName} and ${productName}. Unconfigured vendor ID(s) in queue: ${vendorGapSummary}. Add them in Masters → Products & Acquirer.`
              : `No matching data found for the provided ${acquirerName} and ${productName}.`;
            const data = {
              message: noMatchMessage,
              productName,
              bankName: acquirerName,
            };
            await errorLogs.storeError(data);
            // return {
            //   success: false,
            //   message:
            //     "No matching data found for the provided acquirer and product.",
            // };
            messageError = {
              success: false,
              message: vendorGapSummary
                ? `No transactions were found for the selected acquirer and product. Unconfigured vendor ID(s): ${vendorGapSummary}. Add in Masters → Products & Acquirer.`
                : "No transactions were found for the selected acquirer and product.",
            };

            if (redisLockForManual && type == "manuel") {
              await redis.deleteKeyFromRedis(redisLockForManual);
            }
            break;
          }

          const reconType = getResult.template?.status
            ? getResult.template.reconType
            : true;

          const batchTransactionIds = getCampsData.map(
            (row: any) => row.camspay_ref_no
          );
          let inProgressApplied = false;
          let getAtomBankMerSub = {}
          // Fetch merchant pricing details
          let getMerchantResult: any;

          const merchantCodes = await getCampsData.map(
            (row: any) => row.cp_merchant_id
          );

          const subBillerCodes = await getCampsData.map(
            (row: any) => row.subbiller_id
          );

          try {

            interface AtomBankData {
              bankName: string[];
            }

            let getAtomBankMerSub: { [key: string]: AtomBankData } = {};

            if (getResult.getAtomBank?.length > 0) {
              getCampsData.forEach((row: any) => {
                const key = `${row.cp_merchant_id}-${row.subbiller_id}`;

                if (!getAtomBankMerSub[key]) {
                  getAtomBankMerSub[key] = {
                    bankName: [row.bank_name],
                  };
                } else {
                  if (!getAtomBankMerSub[key].bankName.includes(row.bank_name))
                    getAtomBankMerSub[key].bankName.push(row.bank_name);
                }
              });
            }

            getMerchantResult =
              await merchantAndSubBiller.getTheMerchantPricingDetails(
                acquirerName,
                merchantCodes,
                subBillerCodes,
                getResult.acquirerId,
                getResult.productId,
                getCampsData,
                productName,
                getResult.templatesId,
                getResult.categoryId,
                getResult.subCategoryId,
                getAtomBankMerSub,
                getResult.getAcqCatAndSubId
              );
          } catch (error: any) {
            const data = {
              message: `JSON Parsing Error: ${error.message}`,
              productName,
              bankName: acquirerName,
            };
            await errorLogs.storeError(data);
            console.error("Error fetching merchant pricing details:", error);
            // return {
            //   success: false,
            //   message: "Failed to retrieve merchant pricing details."
            // }
            messageError = {
              success: false,
              // message: "Failed to retrieve merchant pricing details.",
              message:
                "We could not fetch merchant pricing details at the moment. please try again later or contact support.",
            };
            if (redisLockForManual && type == "manuel")
              await redis.deleteKeyFromRedis(redisLockForManual);
            break;
          }

          if (!getMerchantResult || getMerchantResult.status === "error") {
            const data = {
              message: `Error: ${getMerchantResult.message}`,
              productName,
              bankName: acquirerName,
            };
            await errorLogs.storeError(data);
            console.error(
              "Error fetching merchant pricing details:",
              getMerchantResult?.message
            );
            // return {
            //   success: false,
            //   message:
            //     getMerchantResult?.message || "Invalid merchant pricing details.",
            // }
            messageError = {
              success: false,
              message:
                getMerchantResult?.message ||
                // "Invalid merchant pricing details.",
                "The merchant pricing details provided are invalid. please check and try again.",
            };
            if (redisLockForManual && type == "manuel")
              await redis.deleteKeyFromRedis(redisLockForManual);
            break;
          }

          // Get AMC code mapping for split settlement validation
          let amcCodeMappingResult: any = { amcCodeMapping: {}, validEntries: getMerchantResult.validEntries };
          try {
            amcCodeMappingResult = await merchantAndSubBiller.getAmcCodeMappingAndValidate(
              merchantCodes,
              subBillerCodes,
              getMerchantResult.validEntries
            );
            // Update validEntries with AMC code information
            getMerchantResult.validEntries = amcCodeMappingResult.validEntries;
          } catch (error: any) {
            console.error("Error fetching AMC code mapping:", error);
            // Continue with empty mapping if there's an error
            amcCodeMappingResult = { amcCodeMapping: {}, validEntries: getMerchantResult.validEntries };
          }

          // console.log("amcCodeMappingResult", amcCodeMappingResult.amcCodeMapping);
          // console.log("amcCodeMappingResult", amcCodeMappingResult.validEntries);

          inProgressApplied = await this.markTransactionsInProgress(
            batchTransactionIds,
            createdStart,
            createdEnd,
            productName,
            acquirerName
          );
          if (!inProgressApplied) {
            messageError = {
              success: false,
              message:
                "We could not update transaction status to IN PROGRESS. Task creation is aborted to prevent duplicate processing.",
            };
            if (redisLockForManual && type == "manuel")
              await redis.deleteKeyFromRedis(redisLockForManual);
            break;
          }

          // Prepare data object
          const data: any = {
            // settlement_Type : getResult.settlementType,
            settlement_Type: "",
            merchantOnboardingDetails: getMerchantResult.validEntries,
            aquirerOnboardingDetails: getResult.getAcquirerPricingDetails,
            merchantCount: 0,
            totalAmount: 0,
          };

          // Process transactions
          let getProcessResult: any;
          try {
            getProcessResult = await this.processValidTransactions(
              getCampsData,
              getMerchantResult.validEntries,
              getResult.getAcquirerPricingDetails,
              productName,
              acquirerName,
              getMerchantResult.getBankIfNotCategory,
              getMerchantResult.validEntries,
              getResult.getAtomBank,
              getMerchantResult.verifyAtomBankAfterPricing,
              amcCodeMappingResult.amcCodeMapping || {}
            );
            if (!getProcessResult.status) {
              const data = {
                // message: `Error: there have no transaction data . `,
                message: `No valid transaction data is available for processing.`,
                productName,
                bankName: acquirerName,
              };
              await errorLogs.storeError(data);
              // return {
              //   success: false,
              //   message:
              //     "No valid transaction data is available for processing.",
              // };
              messageError = {
                success: false,
                message:
                  "No valid transaction data is available for processing.",
              };
              if (inProgressApplied) {
                await this.revertTransactionsToQueue(
                  batchTransactionIds,
                  createdStart,
                  createdEnd
                );
              }
              if (redisLockForManual && type == "manuel")
                await redis.deleteKeyFromRedis(redisLockForManual);
              break;
            }
          } catch (error: any) {
            console.error("Error processing valid transactions:", error);
            const data = {
              message: `JSON Parsing Error: ${error.message}`,
              productName,
              bankName: acquirerName,
            };
            await errorLogs.storeError(data);
            // return { success: false, message: "Failed to process transactions." };
            messageError = {
              success: false,
              // message: "Failed to process transactions.",
              message:
                "We could not process the transactions. please try again later.",
            };
            if (inProgressApplied) {
              await this.revertTransactionsToQueue(
                batchTransactionIds,
                createdStart,
                createdEnd
              );
            }
            if (redisLockForManual && type == "manuel")
              await redis.deleteKeyFromRedis(redisLockForManual);
            break;
          }

          let getRecordDetails;
          let checkIfAlreadyExists;
          try {
            checkIfAlreadyExists = await record.checkIfAlreadyExists(
              productName,
              acquirerName,
              getProcessResult.validTransactions.length,
              data.merchantOnboardingDetails,
              data.aquirerOnboardingDetails,
              getProcessResult.validTransactions,
              getProcessResult.groupedTransactions,
              false // isRefundOrCharge: false for normal tasks
            );


            if (checkIfAlreadyExists?.busy) {
              console.log(
                `Task creation for ${acquirerName} ${productName} waited. The card with room is already being written.`
              );
              messageError = {
                success: false,
                message: `The card with room for ${acquirerName} and ${productName} is already being written. This run waited and did not create a new card.`,
              };
              if (redisLockForManual && type == "manuel")
                await redis.deleteKeyFromRedis(redisLockForManual);
              break;
            }

            if (!checkIfAlreadyExists?.check)
              getRecordDetails = await record.createRecord(
                reconType,
                productName,
                acquirerName,
                getProcessResult.validTransactions.length || 0
              );
            else {
              getRecordDetails = {
                taskId: checkIfAlreadyExists.taskId,
                id: checkIfAlreadyExists.id,
                documentLength: checkIfAlreadyExists.documentLength,
              };
              getProcessResult.validTransactions =
                checkIfAlreadyExists.transaction;
              getProcessResult.uniqueMerchantCount =
                checkIfAlreadyExists.merchantCount;
              getProcessResult.totalAmount += checkIfAlreadyExists.totalAmount;
              data.merchantOnboardingDetails =
                checkIfAlreadyExists.merchantOnboardingDetails;
              data.aquirerOnboardingDetails =
                checkIfAlreadyExists.aquirerOnboardingDetails;
              getProcessResult.groupedTransactions =
                checkIfAlreadyExists.groupedTransactions;
            }

            if (getProcessResult.refundTransaction.length > 0)
              await reportTransaction.bulkInsertRefundReport(
                getProcessResult.refundTransaction,
                acquirerName,
                productName
              );
          } catch (error: any) {
            console.log(error, "error");

            await taskLogs.saveTaskLogEnd(
              getTaskLogId,
              getRecordDetails.taskId || null,
              getRecordDetails.documentLength || null,
              getProcessResult.validTransactions.length || null,
              "FAILED",
              getProcessResult?.uniqueMerchantCount || null,
              error.message
            );
            console.error("Error creating record:", error);
            const data = {
              message: `Error creating record Task: ${error.message}`,
              productName,
              bankName: acquirerName,
            };
            await errorLogs.storeError(data);
            // return { success: false, message: "Failed to create record." };
            messageError = {
              success: false,
              // message: "Failed to create record.",
              message:
                "We could not create the task record. please try again later.",
            };
            if (inProgressApplied) {
              await this.revertTransactionsToQueue(
                batchTransactionIds,
                createdStart,
                createdEnd
              );
            }
            if (redisLockForManual && type == "manuel")
              await redis.deleteKeyFromRedis(redisLockForManual);
            break;
          }

          // we compressed data for reduce data size here
          data.transactionDetails = await transactionCompressed(
            getProcessResult.validTransactions
          );

          let getResultTransactionDetails: any;
          try {
            if (!checkIfAlreadyExists?.check)
              getResultTransactionDetails =
                await temporaryTransactionDetails.create(data);
            else {
              getResultTransactionDetails =
                await temporaryTransactionDetails.update(
                  {
                    transactionDetails: data.transactionDetails,
                    merchantOnboardingDetails: data.merchantOnboardingDetails,
                    aquirerOnboardingDetails: data.aquirerOnboardingDetails,
                    // totalAmount:   getProcessResult.totalAmount ,
                    merchantCount: getProcessResult.uniqueMerchantCount,
                  }, // Fields to update (spread operator is not needed unless modifying the object)
                  {
                    where: {
                      id: checkIfAlreadyExists.temporaryTransactionDetailsId,
                    },
                  }
                );
            }
          } catch (error: any) {
            await taskLogs.saveTaskLogEnd(
              getTaskLogId || null,
              getRecordDetails.taskId || null,
              getRecordDetails.documentLength || null,
              getProcessResult.validTransactions.length || null,
              "FAILED",
              getProcessResult?.uniqueMerchantCount || null,
              error.message
            );
            console.error("Error storing transaction details:", error);
            const data = {
              message: `Error storing transaction details: ${error.message}`,
              productName,
              bankName: acquirerName,
            };
            await errorLogs.storeError(data);
            // return {
            //   success: false,
            //   message: "Failed to store transaction details.",
            // };
            messageError = {
              success: false,
              // message: "Failed to store transaction details.",
              message:
                "We could not save transaction details. please try again later.",
            };
            if (inProgressApplied) {
              await this.revertTransactionsToQueue(
                batchTransactionIds,
                createdStart,
                createdEnd
              );
            }

            if (redisLockForManual && type == "manuel")
              await redis.deleteKeyFromRedis(redisLockForManual);
            break;
          } finally {
            data.transactionDetails = getProcessResult.validTransactions;
          }
          try {
            await record.updateRecordAfterCheckMerchantAndSub(
              getRecordDetails.id,
              getResultTransactionDetails.id,
              getProcessResult?.uniqueMerchantCount
            );
          } catch (error: any) {
            await taskLogs.saveTaskLogEnd(
              getTaskLogId || null,
              getRecordDetails.taskId || null,
              getRecordDetails.documentLength || null,
              getProcessResult.validTransactions.length || null,
              "FAILED",
              getProcessResult?.uniqueMerchantCount || null,
              error.message
            );
            const data = {
              message: `Error updating record after check : ${error.message}`,
              productName,
              bankName: acquirerName,
            };
            await errorLogs.storeError(data);
            console.error("Error updating record after check:", error);
          }
          // Store data in Redis
          const redisId = generateRedisId(acquirerName, productName);

          data.totalAmount = getProcessResult.totalAmount;

          try {
            await redis.storageFileRedis(
              JSON.stringify(data, null, 2),
              redisId
            );
          } catch (error: any) {
            await taskLogs.saveTaskLogEnd(
              getTaskLogId || null,
              getRecordDetails.taskId || null,
              getRecordDetails.documentLength || null,
              getProcessResult.validTransactions.length || null,
              "FAILED",
              getProcessResult?.uniqueMerchantCount || null,
              error.message
            );
            console.error("Error storing data in Redis:", error);
            const data = {
              message: `Error storing data in Redis : ${error.message}`,
              productName,
              bankName: acquirerName,
            };
            await errorLogs.storeError(data);
            // return { success: false, message: "Failed to store data in Redis." };
            messageError = {
              success: false,
              // message: "Failed to store data in Redis.",
              message:
                "We encountered an issue while saving data. please try again later.",
            };
            if (inProgressApplied) {
              await this.revertTransactionsToQueue(
                batchTransactionIds,
                createdStart,
                createdEnd
              );
            }
            if (redisLockForManual && type == "manuel")
              await redis.deleteKeyFromRedis(redisLockForManual);
            break;
          } finally {
            data.transactionDetails = null;
            //  await redis.close()
          }

          // Final update after Redis storage
          if (getProcessResult.validTransactions.length > 0) {
            try {
              await record.updateRecordAfterUploadToRedisFromCron(
                getRecordDetails.id,
                redisId,
                data.settlement_Type,
                getProcessResult?.uniqueMerchantCount,
                getProcessResult.groupedTransactions,
                reconType,
                getProcessResult.totalAmount
              );
            } catch (error: any) {
              await taskLogs.saveTaskLogEnd(
                getTaskLogId || null,
                getRecordDetails.taskId || null,
                getRecordDetails.documentLength || null,
                getProcessResult.validTransactions.length || null,
                "FAILED",
                getProcessResult?.uniqueMerchantCount || null,
                error.message
              );
              const data = {
                message: `Error updating record after Redis upload : ${error.message}`,
                productName,
                bankName: acquirerName,
              };
              await errorLogs.storeError(data);
              console.error("Error updating record after Redis upload:", error);
            }
          }
          const validTransactions = getProcessResult.validTransactions.map(
            (task: any) => task.camspay_ref_no
          );

          try {
            const moveToReconResult: any = await updateCamsPayDetails(
              validTransactions,
              "MOVE TO RECON",
              createdStart,
              createdEnd,
              false,
              productName
            );
            if (moveToReconResult?.error) {
              await taskLogs.saveTaskLogEnd(
                getTaskLogId || null,
                getRecordDetails.taskId || null,
                getRecordDetails.documentLength || null,
                getProcessResult.validTransactions.length || null,
                "FAILED",
                getProcessResult?.uniqueMerchantCount || null,
                moveToReconResult.details || moveToReconResult.error
              );
              await errorLogs.storeError({
                message: `Error While Change Status in CamspayDB to MOVE TO RECON : ${moveToReconResult.details || moveToReconResult.error}`,
                productName,
                bankName: acquirerName,
              });
              if (inProgressApplied) {
                await this.revertTransactionsToQueue(
                  batchTransactionIds,
                  createdStart,
                  createdEnd
                );
              }
              messageError = {
                success: false,
                message:
                  "Failed to move transactions to MOVE TO RECON. Rolled back to QUEUE.",
              };
              if (redisLockForManual && type == "manuel")
                await redis.deleteKeyFromRedis(redisLockForManual);
              break;
            }
          } catch (error: any) {
            await taskLogs.saveTaskLogEnd(
              getTaskLogId || null,
              getRecordDetails.taskId || null,
              getRecordDetails.documentLength || null,
              getProcessResult.validTransactions.length || null,
              "FAILED",
              getProcessResult?.uniqueMerchantCount || null,
              error.message
            );
            const data = {
              message: `Error While Change Status in CamspayDB to  MOVE TO RECON : ${error.message}`,
              productName,
              bankName: acquirerName,
            };
            await errorLogs.storeError(data);
            console.error("Error fetching merchant pricing details:", error);
          }
          if (getProcessResult.unValidTransactions.length > 0) {
            try {
              await updateCamsPayDetails(
                getProcessResult.unValidTransactions,
                "QUEUE",
                createdStart,
                createdEnd,
                false,
                productName
              );
            } catch (error: any) {
              await taskLogs.saveTaskLogEnd(
                getTaskLogId,
                getRecordDetails.taskId || null,
                getRecordDetails.documentLength || null,
                getProcessResult.validTransactions.length || null,
                "FAILED",
                getProcessResult?.uniqueMerchantCount || null,
                error.message
              );
              const data = {
                // message: `Error While Change Status in CamspayDB to QUEUE : ${error.message}`,
                message: `An error occurred while updating the status in CamspayDB to QUEUE. Please try again later : ${error.message}`,
                productName,
                bankName: acquirerName,
              };
              await errorLogs.storeError(data);
            }
          }

          const endTime = Date.now(); // Capture end time
          const executionTime = (endTime - startTime) / 1000; // Convert to seconds
          await taskLogs.saveTaskLogEnd(
            getTaskLogId,
            getRecordDetails.taskId || null,
            getCampsData.length || null,
            getProcessResult.validTransactions.length || null,
            "SUCCESS",
            getProcessResult?.uniqueMerchantCount || null,
            ""
          );

          // if(checkIfAlreadyExists.check)
          await redis.deleteKeyFromRedis(
            `task-updating-${getRecordDetails.taskId}`
          );

          if (!oneOnceSuccess) oneOnceSuccess = true;
          index++;
        }
        // we need to delete the redis key lock after task complete
        if (redisLockForManual && type == "manuel")
          await redis.deleteKeyFromRedis(redisLockForManual);
      } catch (error) {
        console.log(error);
      } finally {
        return oneOnceSuccess
          ? {
            ...[""],
            executionTime: "",
            success: true,
            // message: "Manual task create successfully .",
            message: "The manual task has been created successfully.",
          }
          : messageError;
      }
      // return data1;
    } catch (error: any) {
      console.error("Unhandled error in createTask:", error);
      const data = {
        // message: `Unhandled error in createTask : ${error}`,
        message: `An unexpected error occurred while creating the task. Please try again later : ${error}`,
        productName,
        bankName: acquirerName,
      };
      await errorLogs.storeError(data);
      return { success: false, message: "An unexpected error occurred." };
    }
  }

  processValidTransactions = async (
    transactions: any[],
    validEntries: any[],
    getAcquirerPricingDetails: any,
    productName: string,
    acquirerName: string,
    getBankIfNotCategory: string[],
    getMerchantPricing: any,
    getAtomBank: string[],
    verifyAtomBankAfterPricing: any,
    amcCodeMapping: any
  ) => {
    try {

      const productCardCheck: any =
        JSON.parse(process.env.PRODUCT_CARD_NETWORK_CHECK || "") || [];

      let totalAmount = 0;
      const uniqueMerchants = new Set();
      const validTransactions = [];
      const unValidTransactions = [];
      const refundTransaction = [];
      let groupedTransactions: any = {};
      let settlementGroup: any = {};
      let minDate: any = null;
      let maxDate: any = null;
      let getAcquirerId;

      interface PricingInfo {
        missingService?: string[];
        merchantName: string;
        merchantCode: string | number;
        subBillerName: string;
        subBillerCode: string | number;
      }

      let atomBankExceptionHandle: any = {};

      let amcCodeExceptionHandle: any = {};

      let checkMerchantPricingFroCard: Record<string, PricingInfo> = {};

      // this condition only for an cc (credit card only )
      let checkCard = true;
      let getMissService: string[] = [];
      const holidayList = await reportTransaction.getHolidaysInRangeMonthData();
      for (const transaction of transactions) {
        checkCard = true;
        let isAtom = true;
        let subName = "";
        let merchantName = "";
        const getMerProServiceName: string[] = [];
        const key = `${transaction.cp_merchant_id}-${transaction.subbiller_id}`;
        let checkAtomBankCategory = getBankIfNotCategory.includes(
          transaction.bank_name == null
            ? ""
            : `${transaction.bank_name.toLocaleLowerCase()}-${key}`
        );
        const isValid = validEntries.some(
          (valid) =>
            valid.merchantId === transaction.cp_merchant_id &&
            valid.subBillerId === transaction.subbiller_id
        );

        if (productCardCheck.includes(productName.toLocaleLowerCase())) {
          // console.log(transaction.card_network,"transaction.card_network ..");

          const getService: string[] = [];
          getAcquirerPricingDetails.map((task: any) => {
            // console.log(task.serviceName,"task.services ..");
            getService.push(task.serviceName);
          });
          if (!getService.includes(transaction.card_network)) {
            checkCard = false;
            if (!getMissService.includes(transaction.card_network))
              getMissService.push(transaction.card_network);
          }
          // here we check the service name have the merchant and sub if not mean we need to ignore that
          getMerchantPricing.map((task: any) => {
            if (
              task.merchantId == transaction.cp_merchant_id &&
              task.subBillerId == transaction.subbiller_id
            ) {
              subName = task.subBillerName;
              merchantName = task.merchantName;
              if (
                transaction.card_network !== null &&
                transaction.card_network !== undefined
              )
                if (!getMerProServiceName.includes(task.service)) {
                  getMerProServiceName.push(task.service);
                }
            }
          });
          if (
            transaction.card_network !== null &&
            transaction.card_network !== undefined
          )
            if (!getMerProServiceName.includes(transaction.card_network)) {
              checkCard = false;
              const key = `${transaction.cp_merchant_id}-${transaction.subbiller_id}`;
              if (!checkMerchantPricingFroCard[key]) {
                checkMerchantPricingFroCard[key] = {
                  merchantCode: transaction.cp_merchant_id,
                  subBillerCode: transaction.subbiller_id,
                  merchantName,
                  subBillerName: subName,
                  missingService: [transaction.card_network],
                };
              } else if (
                !checkMerchantPricingFroCard[key].missingService?.includes(
                  transaction.card_network
                )
              )
                checkMerchantPricingFroCard[key].missingService?.push(
                  transaction.card_network
                );
            }
        }

        const {
          settlementTat,
          fundingBank,
          subBillerName,
          merchantLegalName,
          merchantDbId,
          subBillerDbId,
          allowsWeekendSettlement,
          isHoliday,
          weekEndDay,
          acquirerSettlementMode,
          merchantSettlementMode,
          acquirerId,
          beneficiaryCode,
          cutOffTime,
        } = this.getSettlementAndBank(
          transaction.cp_merchant_id,
          transaction.subbiller_id,
          validEntries
        );
        getAcquirerId = acquirerId;
        //  console.log({"getAtomBank.length":getAtomBank.length});

        // check bank name if not exists in acquirer list we need to throw exception
        if (getAtomBank.length > 0) {


          if (transaction.bank_name) {
            const bankNameLower = transaction.bank_name.toLowerCase();

            let check = true
            if (verifyAtomBankAfterPricing[key]) {
              if (!verifyAtomBankAfterPricing[key].bankName.includes(bankNameLower))
                check = false

            }
            else check = false
            if (!check) {
              if (!atomBankExceptionHandle[key]) {
                isAtom = false;
                if(!checkAtomBankCategory) 
                atomBankExceptionHandle[key] = {
                  merchantId: transaction.cp_merchant_id,
                  subBillerId: transaction.subbiller_id,
                  merchantName: merchantLegalName,
                  subBillerName,
                  acquirerName,
                  bankName: [transaction.bank_name], // keep original case
                };
              } else if (
                !atomBankExceptionHandle[key].bankName.some(
                  (b: any) => b && b.toLowerCase() === bankNameLower
                )
              ) {
              if(!checkAtomBankCategory) 
                atomBankExceptionHandle[key].bankName.push(
                  transaction.bank_name
                )
              }
              isAtom = false;
            }
          } else {
            isAtom = false;
          }
        }

        // Check AMC code if merchant/sub-biller has split settlement
        let isAmcValid = true;
        if (
          amcCodeMapping &&
          amcCodeMapping[key] &&
          amcCodeMapping[key].hasSplitSettlement &&
          !amcCodeMapping[key].skipAmcCheck
        ) {

          const transactionAmcCode = transaction.amc_code || "";
          const transactionSchemeCode = transaction.scheme_code
          const amcCodes = amcCodeMapping[key].amcCodes || [];
          const schemeAmount = transaction.scheme_amount || ""

          const amcCodeValues = amcCodes
            .map((entry: any) => {
              if (!entry) return "";
              if (typeof entry === "string") return entry;
              return entry.code || "";
            })
            .filter((code: string) => code && code.trim() !== "");
  
          if (amcCodeValues.length > 0) {
            if (transactionAmcCode && transactionAmcCode.trim() !== "") {
              // ---- NEW: Multi-AMC logic supporting ALL-match ----
              const allowedAmc = amcCodeValues.map((a: any) =>
                a.toLowerCase().trim()
              );

              const transactionAmcCodeList = transactionAmcCode
                .split("-")
                .map((code: any) => code.toLowerCase().trim());
              const schemeAmountList = schemeAmount.split("-")
                .map((code: any) => parseFloat(code));
              const schemeList = transactionSchemeCode.split("-")
                .map((code: any) => code.toLowerCase().trim());
              // All transaction AMC codes must exist in allowed list
              const hasValidAmcCode = transactionAmcCodeList.every((code: any) =>
                allowedAmc.includes(code)
              );
              // ----------------------------------------------------


              if (!hasValidAmcCode) {
                isAmcValid = false;

                if (!amcCodeExceptionHandle[key]) {
                  amcCodeExceptionHandle[key] = {
                    merchantId: transaction.cp_merchant_id,
                    subBillerId: transaction.subbiller_id,
                    merchantName: merchantLegalName,
                    subBillerName,
                    acquirerName,
                    invalidAmcCodes: {},
                    missingCount: 0,
                  };
                }

                // Track invalid AMC code frequency
                if (
                  !amcCodeExceptionHandle[key].invalidAmcCodes[
                  transactionAmcCode
                  ]
                ) {
                  amcCodeExceptionHandle[key].invalidAmcCodes[
                    transactionAmcCode
                  ] = 0;
                }

                amcCodeExceptionHandle[key].invalidAmcCodes[
                  transactionAmcCode
                ] += 1;
              }
              if (transactionAmcCodeList.length > 0) {
                for (let index = 0; index < transactionAmcCodeList.length; index++) {
                  const element = transactionAmcCodeList[index];
                  schemeAmountList[index] = this.checkAmcAmount(index, transactionAmcCodeList, schemeAmountList, schemeList, transaction.amount);

                  if (schemeAmountList[index] == 0 || isNaN(schemeAmountList[index])) {
                    isAmcValid = false
                    if (!amcCodeExceptionHandle[key]) {
                      amcCodeExceptionHandle[key] = {
                        merchantId: transaction.cp_merchant_id,
                        subBillerId: transaction.subbiller_id,
                        merchantName: merchantLegalName,
                        subBillerName,
                        acquirerName,
                        invalidAmcCodes: {},
                        missingCount: 0,
                        invalidSchemeAmount: {}
                      };
                    }
                    if (
                      !amcCodeExceptionHandle[key].invalidSchemeAmount[
                      transactionAmcCodeList[index]
                      ]
                    ) {
                      amcCodeExceptionHandle[key].invalidSchemeAmount[
                        transactionAmcCodeList[index]
                      ] = 0;
                    }

                    amcCodeExceptionHandle[key].invalidSchemeAmount[
                      transactionAmcCodeList[index]
                    ] += 1;
                  }

                  // console.log({afterCheckAmc:amcAmountList[index],isAmcValid,transactionAmcCodeList:transactionAmcCodeList});
                }

                transaction.scheme_amount = schemeAmountList.join('-')

              }
            } else {
              // Transaction missing AMC code but required
              isAmcValid = false;

              if (!amcCodeExceptionHandle[key]) {
                amcCodeExceptionHandle[key] = {
                  merchantId: transaction.cp_merchant_id,
                  subBillerId: transaction.subbiller_id,
                  merchantName: merchantLegalName,
                  subBillerName,
                  acquirerName,
                  invalidAmcCodes: {},
                  missingCount: 0,
                };
              }

              if (amcCodeExceptionHandle[key].missingCount === undefined) {
                amcCodeExceptionHandle[key].missingCount = 0;
              }

              amcCodeExceptionHandle[key].missingCount += 1;
            }
          }
        }


        // console.log("isAmcValid", isAmcValid);

        if (
          isValid &&
          transaction.refund_status?.toLocaleLowerCase() !==
          "SUCCESSS".toLocaleLowerCase() &&
          checkCard &&
          !checkAtomBankCategory &&
          isAtom &&
          isAmcValid
        ) {
          const key = `${transaction.cp_merchant_id}-${transaction.subbiller_id}`;
          if (!groupedTransactions[key]) {
            (transaction.subBillerName = subBillerName),
              (transaction.merchantLegalName = merchantLegalName);
            transaction.merchantDbId = merchantDbId;
            transaction.subBillerDbId = subBillerDbId;
            transaction.settlementTat = settlementTat;
            transaction.fundingBank = fundingBank;
            transaction.beneficiaryCode = beneficiaryCode;
            transaction.cutOffTime = cutOffTime;
            transaction.allowsWeekendSettlement = allowsWeekendSettlement;
            transaction.isHoliday = isHoliday;
            transaction.weekEndDay = weekEndDay;

            transaction.acquirerSettlementMode = acquirerSettlementMode;
            transaction.merchantSettlementMode = merchantSettlementMode;

            groupedTransactions[key] = transaction;
          }

          const getLessTime: any = await this.calCulateTday(
            groupedTransactions,
            key,
            transaction
          );

          // console.log(getLessTime, "getLessTime")

          if (getLessTime) {
            // we need to add some future  here for funding ..

            (transaction.subBillerName = subBillerName),
              (transaction.merchantLegalName = merchantLegalName);
            transaction.merchantDbId = merchantDbId;
            transaction.subBillerDbId = subBillerDbId;
            transaction.settlementTat = settlementTat;
            transaction.fundingBank = fundingBank;
            transaction.beneficiaryCode = beneficiaryCode;
            transaction.cutOffTime = cutOffTime;
            transaction.allowsWeekendSettlement = allowsWeekendSettlement;
            transaction.isHoliday = isHoliday;
            transaction.weekEndDay = weekEndDay;
            transaction.acquirerSettlementMode = acquirerSettlementMode;
            transaction.merchantSettlementMode = merchantSettlementMode;

            groupedTransactions[key] = transaction;
          }

          const getResult = await groupTransactionsBySettlementDateBeforeTask(
            transaction,
            settlementGroup,
            key,
            [cutOffTime],
            // getTransactionCutOf,
            standSettlementTime,
            allowsWeekendSettlement,
            isHoliday,
            weekEndDay,
            settlementTat,
            subBillerName,
            merchantLegalName,
            holidayList,
            reportTransaction,
          );
          settlementGroup = getResult.groupedTransactions;
          transaction.finalSettlementDate = getResult.finalSettlementDate;
          validTransactions.push(transaction);

          const txnDate = moment(
            getResult.finalSettlementDate,
            "YYYY-MM-DD HH:mm:ss"
          );

          if (!minDate || txnDate.isBefore(minDate)) {
            minDate = txnDate;
          }
          if (!maxDate || txnDate.isAfter(maxDate)) {
            maxDate = txnDate;
          }

          totalAmount += parseFloat(transaction.amount); // Sum up transaction amounts
          uniqueMerchants.add(transaction.cp_merchant_id); // Store unique merchant IDs
        } else if (
          isValid &&
          transaction.refund_status?.toLocaleLowerCase() ==
          "SUCCESSS".toLocaleLowerCase() &&
          checkCard &&
          isAtom
        ) {
          (transaction.subBillerName = subBillerName),
            (transaction.merchantLegalName = merchantLegalName);
          transaction.merchantDbId = merchantDbId;
          transaction.subBillerDbId = subBillerDbId;
          transaction.settlementTat = settlementTat;
          refundTransaction.push(transaction);
        } else {
          unValidTransactions.push(transaction.camspay_ref_no);
        }
      }


      for (const key in atomBankExceptionHandle) {
        if (atomBankExceptionHandle[key]) {
          const element = atomBankExceptionHandle[key];

          // Debug log (safe)

          const errorMessage: any = {
            message: `Missing Bank : ${(element.bankName || []).join(", ")}`,
            bankName: acquirerName || "N/A",       // renamed to acquirerName for clarity
            productName: productName || "N/A",
            merchantName: element.merchantName || "N/A",
            merchantCode: element.merchantId || "N/A",
            subBillerName: element.subBillerName || "N/A",
            subBillerCode: element.subBillerId || "N/A",
          };


          await errorLogs.storeError(errorMessage);
        }
      }

      // console.log("amcCodeExceptionHandle", amcCodeExceptionHandle);

      // Log AMC code validation errors
      for (const key in amcCodeExceptionHandle) {
        if (amcCodeExceptionHandle[key]) {
          const element = amcCodeExceptionHandle[key];

          // Format error message with transaction counts
          const invalidAmcCodes = element.invalidAmcCodes || {};
          const missingCount = element.missingCount || 0;
          const invalidAmcAmount = element.invalidSchemeAmount || {};
          // Build message for invalid AMC codes (transaction has AMC code but not matched with master data)
          const invalidCodeMessages: string[] = [];
          for (const [amcCode, count] of Object.entries(invalidAmcCodes)) {
            const transactionCount = typeof count === 'number' ? count : 0;
            invalidCodeMessages.push(`${amcCode} (${transactionCount})`);
          }

          // Store error for invalid AMC codes (transaction has AMC code but doesn't exist in master data)
          if (invalidCodeMessages.length > 0) {
            const invalidMessage = `Missing AMC Code: ${invalidCodeMessages.join(", ")}`;
            const errorMessage: any = {
              message: invalidMessage,
              bankName: acquirerName || "N/A",
              productName: productName || "N/A",
              merchantName: element.merchantName || "N/A",
              merchantCode: element.merchantId || "N/A",
              subBillerName: element.subBillerName || "N/A",
              subBillerCode: element.subBillerId || "N/A",
            };
            await errorLogs.storeError(errorMessage);
          }

          // Build message for invalid AMC codes (transaction has AMC code but not matched with master data)
          const invalidAmcAmountMessages: string[] = [];
          for (const [amcCode, count] of Object.entries(invalidAmcAmount)) {
            const transactionCount = typeof count === 'number' ? count : 0;
            invalidAmcAmountMessages.push(`${amcCode} (${transactionCount})`);
          }

          // Store error for invalid AMC codes (transaction has AMC code but doesn't exist in master data)
          if (invalidAmcAmountMessages.length > 0) {
            const invalidMessage = `Invalid AMC Amount: ${invalidAmcAmountMessages.join(", ")}`;
            const errorMessage: any = {
              message: invalidMessage,
              bankName: acquirerName || "N/A",
              productName: productName || "N/A",
              merchantName: element.merchantName || "N/A",
              merchantCode: element.merchantId || "N/A",
              subBillerName: element.subBillerName || "N/A",
              subBillerCode: element.subBillerId || "N/A",
            };
            await errorLogs.storeError(errorMessage);
          }

          // Store separate error for missing AMC codes (transaction doesn't have AMC code)
          if (missingCount > 0) {
            const missingMessage = `Transaction AMC Code not exists: ${missingCount} transaction${missingCount > 1 ? 's' : ''} do not have AMC code but merchant/sub-biller has split settlement configured`;
            const errorMessage: any = {
              message: missingMessage,
              bankName: acquirerName || "N/A",
              productName: productName || "N/A",
              merchantName: element.merchantName || "N/A",
              merchantCode: element.merchantId || "N/A",
              subBillerName: element.subBillerName || "N/A",
              subBillerCode: element.subBillerId || "N/A",
            };
            await errorLogs.storeError(errorMessage);
          }
        }
      }


      if (getMissService.length > 0) {
        let collectService = "";
        let checkIfNull = false;
        getMissService.map((service) => {
          if (service !== null && service !== "" && service !== "null") {
            collectService += `${service}, `;
          } else {
            checkIfNull = true;
          }
        });
        const data = {
          message: `Need to add this service field in Acquirer Pricing Details : ${collectService}`,
          // message: `This ${collectService} field is part of the acquirer’s service pricing — it needs to be included to make sure we calculate fees correctly.`,
          productName,
          bankName: acquirerName,
        };

        await errorLogs.storeError(data);
        if (checkIfNull) {
          const data = {
            message: `NULL or empty entries were identified in the card_network column of the transaction database, which may impact downstream processing or data integrity checks.`,
            productName,
            bankName: acquirerName,
          };
          await errorLogs.storeError(data);
        }
      }
      // commend of the code for the service field in merchant and subBiller Pricing Details for temp 
      // if (Object.keys(checkMerchantPricingFroCard).length > 0) {
      //   let collectService = ``;
      //   for (let [key, merchant] of Object.entries(
      //     checkMerchantPricingFroCard
      //   )) {
      //     if (merchant.missingService) {
      //       merchant.missingService.map(
      //         (missService) => (collectService += `${missService} ,`)
      //       );
      //     }
      //     const data = {
      //       message: `Need to add this service field in merchant and subBiller Pricing Details : ${collectService}`,
      //       merchantName: merchant.merchantName,
      //       merchantCode: merchant.merchantCode,
      //       subBillerName: merchant.subBillerName,
      //       subBillerCode: merchant.subBillerCode,
      //       productName,
      //       bankName: acquirerName,
      //     };

      //     await errorLogs.storeError(data);
      //   }
      // }

      if (validTransactions.length == 0)
        return { status: false, message: "error .." };

      const getAllData: any = [];
      // those step we used to reduce the dB call for getting holiday for the settlement and also reduce the memory issue as well
      let startDate = minDate ? minDate.format("YYYY-MM-DD") : null;
      let endDate = maxDate ? maxDate.format("YYYY-MM-DD") : null;

      // console.log(startDate, minDate, endDate,maxDate);

      // Convert to Date object
      startDate = startDate ? new Date(startDate) : null;
      endDate = endDate ? new Date(endDate) : null;

      // console.log(startDate, endDate, "endDate ...");

      const getDateList = await reportTransaction.getHolidaysInRange(
        startDate.toISOString().split("T")[0],
        endDate.toISOString().split("T")[0]
      );

      for (const key in settlementGroup) {
        if (settlementGroup.hasOwnProperty(key)) {
          //  console.log(settlementGroup,"settlementGroup ...")

          const settlementReport = settlementGroup[key].settlementReport;
          if (!settlementReport) {
            console.log(`  No settlement report found for ${key}`);
            continue; // Skip to next key if undefined
          }

          const amcMapping = amcCodeMapping && amcCodeMapping[key];
          const hasSplitSettlement =
            amcMapping && amcMapping.hasSplitSettlement === true;

          for (const date in settlementReport) {
            if (settlementReport.hasOwnProperty(date)) {
              const getDate = await reportTransaction.getNextWorkingDate(
                getDateList,
                settlementReport[date].settlementDate.split(" ")[0],
                settlementReport[date].allowsWeekendSettlement,
                settlementReport[date].isHoliday,
                settlementReport[date].weekEndDay
              );

              settlementReport[date].settlementDate = `${getDate} ${settlementReport[date].settlementDate.split(" ")[1]
                }`;
              settlementReport[date].acquirerId = getAcquirerId;
              settlementReport[date].acquirerName = acquirerName;

              settlementReport[date].hasSplitSettlement = !!hasSplitSettlement;

              // console.log(`  Date: ${date}, Data....:`, settlementReport[date]);
              getAllData.push(settlementReport[date]);
            }
          }
        }
      }
      await clientReport.query("BEGIN");
      try {
        await reportTransaction.bulkInsertWithSubAndMerchantBeforeTaskCreate(
          getAllData,
          clientReport,
          productName,
          "Not yet started"
        );
        await clientReport.query("COMMIT");
      } catch (error) {
        await clientReport.query("ROLLBACK");
        throw error;
      }
      return {
        status: true,
        validTransactions,
        totalAmount,
        refundTransaction,
        unValidTransactions,
        uniqueMerchantCount: uniqueMerchants.size,
        transactionsCount: validTransactions.length,
        groupedTransactions,
      };
    } catch (error: any) {
      console.log(error);

      const data = {
        message: `Error While Process Transaction : ${error.message}`,
      };
      await errorLogs.storeError(data);
      return {
        status: false,
        message: "Failed while processing transaction data.",
      };
    }
  };

  getSettlementAndBank = (
    merchantId: string,
    subBillerId: string,
    validEntries: any[]
  ) => {
    const entry = validEntries.find(
      (valid) =>
        valid.merchantId === merchantId && valid.subBillerId === subBillerId
    );


    if (!entry) {
      return { error: "Merchant or Sub-Biller not found" };
    }

    return {
      settlementTat: entry.settlementTat,
      fundingBank: entry.fundingBank,
      allowsWeekendSettlement: entry.allowsWeekendSettlement,
      isHoliday: entry.isHoliday,
      weekEndDay: entry.weekEndDay,
      merchantDbId: entry.merchantDBId,
      subBillerDbId: entry.subBillerDBId,
      subBillerName: entry.subBillerName,
      merchantLegalName: entry.merchantName,
      acquirerSettlementMode: entry.acquirerSettlementMode,
      merchantSettlementMode: entry.merchantSettlementMode,
      acquirerId: entry.acquirerId,
      beneficiaryCode: entry.beneficiaryCode,
      cutOffTime: entry.cutOffTime,
    };
  };

  checkAmcAmount = (index: number, transactionAmcCodeList: string[], schemeAmountList: any[], schemeList: any[], tran_amount: any) => {
    try {

      const lengths = [schemeAmountList, schemeList, transactionAmcCodeList].map(list => list.length);

      if (transactionAmcCodeList.length == 1 && schemeAmountList.length == 1 && schemeList.length == 1 && schemeAmountList[index] == 0)
        return tran_amount

      if (schemeAmountList.length !== schemeList.length) return 0

      if (new Set(lengths).size !== 1) return 0;

      return schemeAmountList[index] || 0

    } catch (error) {

    }
  }

  calCulateTday(groupedTransactions: any, key: any, item: any) {
    try {
      const formatDate = (dateStr: string) => {
        const [day, month, year, time] = dateStr.split(/[/ ]/);
        return new Date(`${year}-${month}-${day}T${time}`);
      };

      // const date1 :any = this.formatToStandard(groupedTransactions[key].trxn_date.split(" ")[0],groupedTransactions[key].trxn_date.split(" ")[1]);
      // const date2 :any = this.formatToStandard(item.trxn_date.split(" ")[0],item.trxn_date.split(" ")[1]);
      const date1: any = formatDate(groupedTransactions[key].trxn_date);
      const date2: any = formatDate(item.trxn_date);

      return date1.getTime() > date2.getTime();
    } catch (error) {
      console.log(error);

      throw error;
    }
  }

  formatToStandard(inputDate: string, inputTime: string = "00:00:00"): string {
    let date: any;

    // Handle YYYYMMDDHHMMSS format
    if (/^\d{14}$/.test(inputDate)) {
      const year = inputDate.substring(0, 4);
      const month = inputDate.substring(4, 6);
      const day = inputDate.substring(6, 8);
      const hour = inputDate.substring(8, 10);
      const minute = inputDate.substring(10, 12);
      const second = inputDate.substring(12, 14);
      date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
    }
    // Handle YYYYMMDD format
    else if (/^\d{8}$/.test(inputDate)) {
      const year = inputDate.substring(0, 4);
      const month = inputDate.substring(4, 6);
      const day = inputDate.substring(6, 8);
      date = new Date(`${year}-${month}-${day}T${inputTime}Z`);
    }
    // Handle Unix Timestamp (Epoch)
    else if (/^\d{10}$/.test(inputDate)) {
      date = new Date(parseInt(inputDate) * 1000);
    }
    // Handle other standard date formats
    else {
      date = new Date(inputDate);
    }

    if (isNaN(date.getTime())) {
      return "Invalid Date";
    }

    // Format YYYY-MM-DD HH:MM:SS
    const formattedDate = date.toISOString().split("T")[0]; // Extract YYYY-MM-DD
    const formattedTime = date.toTimeString().split(" ")[0]; // Extract HH:MM:SS

    // return `${formattedDate} ${formattedTime}`;
    return date;
  }

  isWithinBufferBeforeNextTrigger(
    intervalInMinutes: number,
    bufferMinutes: number = 3,
    testDate?: Date
  ): boolean {
    // const now = testDate || new Date();
    // const currentMinutes = now.getUTCMinutes();
    // const currentSeconds = now.getUTCSeconds();
    // const currentHours = now.getUTCHours();

    // const totalMinutes = currentHours * 60 + currentMinutes;
    // const minutesIntoCurrentInterval = totalMinutes % intervalInMinutes;

    // let minutesUntilNextTrigger: number;

    // // ✅ Fix: block at exact trigger time
    // if (minutesIntoCurrentInterval === 0 && currentSeconds === 0) {
    //   minutesUntilNextTrigger = 0;
    // } else {
    //   minutesUntilNextTrigger = intervalInMinutes - minutesIntoCurrentInterval;
    //   if (currentSeconds > 0) {
    //     minutesUntilNextTrigger -= 1;
    //   }
    // }

    // return minutesUntilNextTrigger <= bufferMinutes;
    const now = testDate || new Date();

    // Convert UTC to IST
    const istOffsetMinutes = 5 * 60 + 30;
    const istDate = new Date(now.getTime() + istOffsetMinutes * 60000);

    const istHours = istDate.getHours();
    const istMinutes = istDate.getMinutes();

    // 🚫 Block 1:00 PM to 1:04 PM IST
    if (istHours === 13 && istMinutes >= 0 && istMinutes < 30) {
      return false;
    }

    return true; // ✅ allowed at all other times
  }
}

const reconTaskCreateTask = new ReconTaskCreateTask();

export default reconTaskCreateTask;
