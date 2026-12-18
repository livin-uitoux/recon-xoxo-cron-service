import fs from "fs";
import path from "path";
import { BlobServiceClient } from "@azure/storage-blob";
import Azure from "../services/azureCloud";
import { DefaultAzureCredential } from "@azure/identity";
import { SecretClient } from "@azure/keyvault-secrets";
import { QueryTypes } from "sequelize";

import moment from "moment";
import { v4 as uuidv4 } from "uuid";

import pgDatabaseForMaster from "../database/pgDatabaseForMaster"; // Ensure you're using a Pool instance
import pgDataForReport from "../database/pgDatabaseForReport";
import { sequelize } from "../database/database";
const zlib = require("zlib");
const BATCH_SIZE = 5000; // Define batch size to avoid exceeding PostgreSQL parameter limits
const CAMSPAY_UPI_OFFLINE_PRODUCT_NAME = (() => {
  const configuredValue = process.env.CAMSPAY_UPI_OFFLINE_PRODUCT_NAME;

  if (!configuredValue) {
    return ["UPI/OFFLINE"];
  }

  try {
    const parsedValue = JSON.parse(configuredValue);
    if (Array.isArray(parsedValue) && parsedValue.length > 0) {
      return parsedValue;
    }
  } catch (error) { }

  return [configuredValue];
})();

async function transactionCompressed(transactions: any[]) {
  try {
    const compressed = await zlib.gzipSync(JSON.stringify(transactions));
    return compressed;
  } catch (error) {
    throw error;
  }
}

async function getDateRangeKeepFirst(createdDate: any, lessDate: any, greaterDate: any) {
  const date = moment(createdDate);

  const createdStart = date.clone().startOf("month").format("YYYY-MM-DD");
  const createdEnd = date.clone().add(1, "month").startOf("month").format("YYYY-MM-DD");

  if (!lessDate || !greaterDate) {
    // First range
    return { createdStart, createdEnd, lessDate: createdStart, greaterDate: createdEnd };
  }

  if (moment(createdDate).isBefore(moment(lessDate))) {
    lessDate = createdStart; // earlier month
  }
  if (moment(createdDate).isSameOrAfter(moment(greaterDate))) {
    greaterDate = createdEnd; // later month
  }

  return { createdStart: lessDate, createdEnd: greaterDate, lessDate, greaterDate };
}

async function transactionUnCompressed(transactions: any[]) {
  try {
    const getUnCompressed = await zlib.gunzipSync(transactions);
    return JSON.parse(getUnCompressed);
  } catch (error) {
    throw error;
  }
}

async function getAzureContainerID() {
  try {
    const instanceId = process.env.HOSTNAME || uuidv4();
    // Instance ID generated for tracking
    return instanceId;
  } catch (error) { }
}

const isCamspayUpiOfflineProduct = (productName?: string) =>
  CAMSPAY_UPI_OFFLINE_PRODUCT_NAME.includes(productName || "");

const getCamspayTransactionTable = (productName?: string) =>
  isCamspayUpiOfflineProduct(productName)
    ? "camspay_upi_offline_trxn_details"
    : "reportTransactionsNonDirect";

async function updateCamsPayDetails(
  getTransactionId: any,
  status: any,
  createdStart: any,
  createdEnd: any,
  is_already_reconciliation = false,
  productName?: string
) {
  try {
    if (!Array.isArray(getTransactionId) || getTransactionId.length === 0) {
      return { message: "Transaction IDs must be a non-empty array" };
    }

    console.log(
      `Updating ${getTransactionId.length} transactions in batches of ${BATCH_SIZE}...`
    );

    let updatedRecords: any = [];

    // Process updates in batches
    for (let i = 0; i < getTransactionId.length; i += BATCH_SIZE) {
      const batch = getTransactionId.slice(i, i + BATCH_SIZE);
      const batchResult = await updateCamsPayBatch(
        batch,
        status,
        createdStart,
        createdEnd,
        is_already_reconciliation,
        productName
      );
      if (batchResult.updatedRecords && batchResult.updatedRecords.length > 0) {
        updatedRecords = updatedRecords.concat(batchResult.updatedRecords);
      }
    }

    return {
      message: "Update successful",
      updatedRecordsCount: updatedRecords.length,
      updatedRecords,
    };
  } catch (error: any) {
    console.error("Database query error:", error);
    return { error: "Internal server error", details: error.message };
  }
}

// Function to process a single batch
async function updateCamsPayBatch(
  batchTransactionIds: any,
  status: any,
  createdStart: any,
  createdEnd: any,
  is_already_reconciliation: boolean,
  productName?: string
) {
  if (batchTransactionIds.length === 0) return { updatedRecords: [] };

  try {
    const placeholders = batchTransactionIds
      .map((_: any, i: any) => `$${i + 3}`)
      .join(",");

    const sourceTable = getCamspayTransactionTable(productName);
    const query = `
      UPDATE reportschema."${sourceTable}"
      SET recon_status = $1 ,is_already_reconciliation = $2
      WHERE camspay_ref_no IN (${placeholders}) 
      AND created_date >= DATE '${createdStart} 00:00:00'
      AND created_date < DATE '${createdEnd} 00:00:00'
      RETURNING camspay_ref_no;
    `;
    // checkTransactionReport
    // reportTransactionsNonDirect
    const values = [status, is_already_reconciliation, ...batchTransactionIds];

    // Execute query
    const result = await pgDataForReport.query(query, values);

    return { updatedRecords: result.rows };
  } catch (error: any) {
    console.error("Error updating batch:", error);
    return { updatedRecords: [], error: "Batch update failed", details: error.message };
  }
}

async function updateCamsPayDetailsAfterRecon(
  getTransaction: any,
  status: string,
  reconId: string,
  clientReport: any,
  createdStart: any,
  createdEnd: any,
  batchSize = 10000, // Process in batches
  productName?: string
) {
  try {
    // console.log("Processing transactions in batches...");

    if (!Array.isArray(getTransaction) || getTransaction.length === 0) {
      return { message: "Transaction data must be a non-empty array" };
    }

    let updatedRecords = [];

    for (let i = 0; i < getTransaction.length; i += batchSize) {
      const batch = getTransaction.slice(i, i + batchSize);

      // Extract data for batch processing
      const camspayRefNos = batch.map((t) => t.camspay_ref_no);

      const caseMerchant = batch
        .map(
          (t) =>
            `WHEN camspay_ref_no = '${t.camspay_ref_no}' THEN '${t.merchantName}'`
        )
        .join(" ");
      const caseSubBiller = batch
        .map(
          (t) =>
            `WHEN camspay_ref_no = '${t.camspay_ref_no}' THEN '${t.subBillerName}'`
        )
        .join(" ");
      const caseSettlement = batch
        .map(
          (t) =>
            `WHEN camspay_ref_no = '${t.camspay_ref_no}' THEN '${t.finalSettlementDate}'`
        )
        .join(" ");
      const caseSettlement_funding_amount = batch
        .map(
          (t) =>
            `WHEN camspay_ref_no = '${t.camspay_ref_no}' THEN '${t.settlement_funding_amount || 0
            }'`
        )
        .join(" ");

      const transactionFee = batch
        .map(
          (t) =>
            `WHEN camspay_ref_no = '${t.camspay_ref_no}' THEN '${t.transactionFee || 0
            }'`
        )
        .join(" ");

      const transactionTax = batch
        .map(
          (t) =>
            `WHEN camspay_ref_no = '${t.camspay_ref_no}' THEN '${t.transactionTax || 0
            }'`
        )
        .join(" ");

      const net_settlement_amount = batch
        .map(
          (t) =>
            `WHEN camspay_ref_no = '${t.camspay_ref_no}' THEN '${t.net_settlement_amount || 0
            }'`
        )
        .join(" ");

      const sourceTable = getCamspayTransactionTable(productName);
      const query = `
      UPDATE reportschema."${sourceTable}"
      SET 
        recon_status = $1, 
        recon_id = $2, 
        merchant_name = CASE ${caseMerchant} ELSE merchant_name END, 
        subbiller_name = CASE ${caseSubBiller} ELSE subbiller_name END, 
        settlement_date = CASE ${caseSettlement} ELSE settlement_date END,
        settlement_funding_amount = CASE ${caseSettlement_funding_amount} ELSE settlement_funding_amount END,
        transaction_fee = CASE ${transactionFee} ELSE transaction_fee END,
        transaction_tax = CASE ${transactionTax} ELSE transaction_tax END,
        net_settlement_amount = CASE ${net_settlement_amount} ELSE net_settlement_amount END
      WHERE camspay_ref_no IN (${camspayRefNos
          .map((_, i) => `$${i + 3}`)
          .join(",")})
          AND created_date >= DATE '${createdStart} 00:00:00'
          AND created_date < DATE '${createdEnd} 00:00:00'
    `;

      const values = [status, reconId, ...camspayRefNos];

      const result = await clientReport.query(query, values);

      if (result.rowCount > 0) {
        updatedRecords.push(...result.rows);
      }

      console.log(
        `Batch ${i / batchSize + 1} updated: ${result.rowCount} rows`
      );
    }

    return { message: "Batch update completed", updatedRecords };
  } catch (error: any) {
    console.error("Database query error:", error);
    return { error: "Internal server error", details: error.message };
  }
}

async function getSecret() {
  // Replace with  Azure Key Vault nam
  const keyVaultUrl = `https://kv-recon-app.vault.azure.net`;

  // Create a SecretClient using DefaultAzureCredential
  const credential = new DefaultAzureCredential();
  const client = new SecretClient(keyVaultUrl, credential);

  try {
    // Replace with your secret's name
    const secretName = "fileName";
    const secret = await client.getSecret(secretName);
    console.log(`Retrieved secret: ${secret.value}`);

    return secret.value;
  } catch (err: any) {
    console.error("Error retrieving the secret:", err.message);
  }
}

const calculateDateForTrans = (campsPayTx: any, matchingAcquirerTx: any) => {
  try {
    if (!matchingAcquirerTx) {
      return { status: false, message: "No Matching Acquirer Record" };
    }

    const possibleFormats = [
      // Numeric dates with time
      "DD/MM/YYYY HH:mm:ss",
      "YYYY-MM-DD HH:mm:ss",
      "MM/DD/YYYY HH:mm:ss",
      "YYYY/MM/DD HH:mm:ss",
      "DD-MM-YYYY HH:mm:ss",
      "DD MM YYYY HH:mm:ss",
      "YYYY-MM-DDTHH:mm:ss.SSSZ", // ISO Format

      // Numeric dates without time
      "DD/MM/YYYY",
      "YYYY-MM-DD",
      "MM/DD/YYYY",
      "YYYY/MM/DD",
      "DD-MM-YYYY",
      "DD MM YYYY",

      // Short month names
      "DD-MMM-YYYY HH:mm:ss",
      "DD-MMM-YYYY",
      "DD MMM YYYY HH:mm:ss",
      "DD MMM YYYY",

      // Full month names
      "DD-MMMM-YYYY HH:mm:ss",
      "DD-MMMM-YYYY",
      "DD MMMM YYYY HH:mm:ss",
      "DD MMMM YYYY"
    ];

    // ✅ Parse CampsPay date
    const campsPayTime = moment(campsPayTx.trxn_date, possibleFormats, true);

    // ✅ Parse Acquirer date (unknown format)
    const acquirerDateRaw =
      matchingAcquirerTx["Transaction date"] || matchingAcquirerTx.trxn_date;
    const acquirerTime = moment(acquirerDateRaw, possibleFormats, true);

    // ✅ Check if dates are valid
    if (!campsPayTime.isValid()) {
      return { status: false, message: "Invalid CampsPay Date Format" };
    }
    if (!acquirerTime.isValid()) {
      return { status: false, message: "Invalid Acquirer Date Format" };
    }

    // ✅ Calculate time difference in minutes
    const timeDifference = acquirerTime.diff(campsPayTime, "minutes");

    if (timeDifference < 0) {
      return {
        status: false,
        message: "Invalid (Acquirer Date is earlier than CampsPay Date)",
      };
    } else if (timeDifference > 5) {
      return {
        status: false,
        message: "Date Mismatch (Beyond 5 min tolerance)",
      };
    }

    return { status: true, message: "Completed" };
  } catch (error) {
    console.error("Error in calculateDateForTrans:", error);
    return { status: false, message: "Unexpected Error" };
  }
};

const generateRedisId = (prefix: string, identifier: string): string => {
  const timestamp = Date.now(); // Current timestamp in milliseconds
  return `${prefix}:${identifier}:${timestamp}`;
};

function isFileExists(type: string, folderPath: string) {
  try {
    if (type == "local") {
      console.log(`../../${process.env.LOCAL_FILE_NAME}/${folderPath}`);
      const filePath = path.join(
        __dirname,
        `../../${process.env.LOCAL_FILE_NAME}/${folderPath}`
      );
      // Check if the file exists
      if (fs.existsSync(filePath)) {
        console.log("The file name is already exists!");
        return {
          status: false,
          message: "The file name is already exists!",
        };
      }
    }
    return { status: true, message: "the file name not exists" };
  } catch (error: any) {
    return { status: false, message: error.message };
  }
}

async function checkIfBlobExists(
  sharedKeyCredential: any,
  accountName: string,
  containerName: string,
  blobName: string
) {
  try {
    const blobServiceClient = new BlobServiceClient(
      `https://${accountName}.blob.core.windows.net`,
      sharedKeyCredential
    );

    const containerClient = blobServiceClient.getContainerClient(containerName);
    const blockBlobClient = containerClient.getBlockBlobClient(blobName);

    const exists = await blockBlobClient.exists();

    if (exists)
      return { status: exists, message: "The file name already exists " };
    else return { status: exists, message: "The file name not found" };
  } catch (err: any) {
    console.error("Error checking if blob exists:", err.message);
    throw err;
  }
}

async function uploadFileOneByOne(
  req: any,
  localFolderPath: string,
  file: any
) {
  try {
    // Access the uploaded file via req.file
    const payload = req.body;
    // Resolve the full path for saving the file
    const fullPath = path.join(localFolderPath);

    // Check if the directory exists, if not, create it
    if (!fs.existsSync(fullPath)) {
      fs.mkdirSync(fullPath, { recursive: true });
    }
    // Create the complete filename with the specified payload fileName and extension
    const finalFileName = file.fileName;

    if (payload.provider === "azure") {
      //  azure upload cloud
      const azureUpload = new Azure();
      // await createFile(file, payload, fullPath, res, req, finalFileName);
      const filePath = path.resolve(
        __dirname,
        `../../${process.env.LOCAL_FILE_NAME}/${finalFileName}`
      );
      const getUpload = await azureUpload.uploadFile(
        filePath,
        `${payload.path}/${finalFileName}`,
        file.mimetype
      );

      if (getUpload.status) {
        fs.unlink(filePath, (err) => {
          if (err) {
            return { status: false, message: "File upload failed" };
          }
          console.log("File deleted successfully");
        });
        return { ...getUpload };
      } else {
        fs.unlink(filePath, (err) => {
          if (err) {
            return { status: false, message: "File upload failed" };
          }
          console.log("File deleted successfully");
        });
        return { ...getUpload };
      }
    }
  } catch (err: any) {
    console.log(err);
    return { status: false, message: err.message, url: "" };
  }
}

async function calCulateTday(groupedTransactions: any, key: any, item: any) {
  // try {
  // return new Date(groupedTransactions[key].trxn_date).getTime() > new Date(item.trxn_date).getTime()
  // } catch (error) {
  //   throw error
  // }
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
    throw error;
  }
}

const calculateSettlementDate = (
  transaction: any
): {
  settlementDate: moment.Moment;
  formattedDate: string;
  status: string;
  trxn_date: string;
} => {
  // let settlementDate = moment.tz(transaction.trxn_date, "DD/MM/YYYY HH:mm:ss", "Asia/Kolkata" );
  let settlementDate = moment(transaction.trxn_date, "DD/MM/YYYY HH:mm:ss");
  //  let settlementDate = moment.tz(transaction.trxn_date, "YYYY-MM-DD HH:mm:ss", "Asia/Kolkata");

  // Parse settlement TAT
  const settlementTat = transaction.settlementTat;

  if (settlementTat == null || String(settlementTat).trim() === "") {
    const now = moment().tz("Asia/Kolkata");
    return {
      trxn_date: transaction.trxn_date,
      settlementDate: now,
      formattedDate: "No Data",
      status: "Low",
    };
  }

  if (settlementTat.toLowerCase() === "TDay".toLocaleLowerCase()) {
    settlementDate.add(24, "hours");
  } else if (/^T\+\d+$/.test(settlementTat)) {
    const [, days] = settlementTat.split("+");
    const daysInt = parseInt(days, 10);
    if (!isNaN(daysInt) && daysInt >= 1 && daysInt <= 7) {
      settlementDate.add(daysInt, "days");
    }
  }

  // Calculate hours remaining
  const now = moment().tz("Asia/Kolkata");
  const hoursRemaining = settlementDate.diff(now, "hours");

  // Determine status based on remaining hours
  let status = "Low"; // Default status

  if (hoursRemaining <= 1) {
    status = "High"; // 🔴 Alert: Due in less than 1 hour
  } else if (hoursRemaining <= 3) {
    status = "Medium"; // 🟠 Warning: Due in less than 3 hours
  } else if (hoursRemaining > 8) {
    status = "Low"; // 🟢 Safe: More than 8 hours left
  }

  return {
    trxn_date: transaction.trxn_date,
    settlementDate,
    formattedDate: `Due in ${settlementDate.format("D MMM YYYY, h:mmA")}`,
    status,
  };
};

// Compare transactions based on settlement date
const compareSettlement = (transactions: any) => {
  let earliestSettlement: moment.Moment | null = null;
  let earliestKey = "";
  let earliestStatus = "";
  let transactionDate = "";

  for (const key in transactions) {
    const { settlementDate, formattedDate, status, trxn_date }: any =
      calculateSettlementDate(transactions[key]);

    if (!earliestSettlement || settlementDate.isBefore(earliestSettlement)) {
      earliestSettlement = settlementDate;
      earliestKey = key;
      earliestStatus = status;
      transactionDate = trxn_date;
    }
  }

  return {
    transactionDate,
    earliestKey,
    earliestSettlementFormatted: earliestSettlement
      ? `Due in ${earliestSettlement.format("D MMM YYYY, h:mmA")}`
      : "No Data",
    earliestStatus,
  };
};

const compareSettlementForAmountDispute = (transactions: any) => {
  let earliestSettlement: moment.Moment | null = null;
  let earliestKey = "";
  let earliestStatus = "";

  const { settlementDate, formattedDate, status } =
    calculateSettlementDate(transactions);

  if (!earliestSettlement || settlementDate.isBefore(earliestSettlement)) {
    earliestSettlement = settlementDate;
    // earliestKey = key;
    earliestStatus = status;
  }

  return {
    earliestKey,
    earliestSettlementFormatted: earliestSettlement
      ? `Due in ${earliestSettlement.format("D MMM YYYY, h:mmA")}`
      : "No Data",
    earliestStatus,
  };
};

const userLists = async (data: any) => {
  try {
    const payload = data;
    const { id, userIds, searchKey } = payload;

    let whereClause = `1=1`;
    const values: any[] = [];
    let idx = 1;

    if (id) {
      whereClause += ` AND u.id = $${idx++}`;
      values.push(id);
    } else if (userIds && userIds.length > 0) {
      whereClause += ` AND u.id = ANY($${idx++})`;
      values.push(userIds);
    } else if (searchKey) {
      whereClause += ` AND (u.username ILIKE $${idx} OR u.email ILIKE $${idx} OR u."mobileNumber" ILIKE $${idx})`;
      values.push(`%${searchKey}%`);
      idx++;
    }

    const query = `
      SELECT 
        u.*, 
        ur.id AS "userRoleId", ur."userId" AS "userRoleUserId", ur."roleId" AS "userRoleRoleId",
        r.id AS "roleId", r.name AS "roleName"
      FROM masterschema."users" u
      LEFT JOIN masterschema."userRoles" ur ON u.id = ur."userId"
      LEFT JOIN masterschema."roles" r ON ur."roleId" = r.id
      WHERE ${whereClause}
      ORDER BY u."createdAt" DESC;
    `;

    const usersResult = await pgDatabaseForMaster.query(query, values);
    const users = usersResult?.rows || [];

    return {
      data: {
        success: true,
        message: "Data fetched successfully",
        data: { rows: users, count: users.length },
      },
    };
  } catch (err: any) {
    console.error("Error in userLists:", err);
    return { success: false, message: err.message };
  }
};

const killOldConnections = async () => {
  try {
    const durationMinutes = process.env.CONNECTION_MAX_DURATION || 20; // Default 20 mins
    console.log(`⏳ Checking for connections older than ${durationMinutes} minutes...`);

    // Start a transaction for safety
    await sequelize.transaction(async (t: any) => {
      // Fetch all PIDs older than threshold, excluding current backend
      const fetchQuery = `
        SELECT pid, usename, application_name, client_addr, state, 
                now() - backend_start AS connection_duration
        FROM pg_stat_activity
        WHERE datname = 'recon_xoxo_transactions'
          AND pid <> pg_backend_pid()
          AND now() - backend_start > interval '${durationMinutes} minutes';
      `;

      const oldConnections: any[] = await sequelize.query(fetchQuery, {
        type: QueryTypes.SELECT,
        transaction: t,
      });

      if (!oldConnections.length) {
        console.log("✅ No connections older than threshold found.");
        return;
      }

      console.log(`⚠️ Found ${oldConnections.length} stale connections. Terminating...`);

      for (const conn of oldConnections) {
        console.log(
          `🔪 Killing PID: ${conn.pid}, User: ${conn.usename}, Duration: ${conn.connection_duration}`
        );
        await sequelize.query(
          `SELECT pg_terminate_backend(:pid);`,
          {
            replacements: { pid: conn.pid },
            type: QueryTypes.SELECT,
            transaction: t,
          }
        );
      }

      console.log("✅ Old/stale connections terminated successfully.");
    });
    return {
      success: true,
      message: "Success"
    }
  } catch (error: any) {
    console.error("❌ Error while terminating old connections:", error.message);
    return {
      success: false,
      error: error?.message
    }
  }
};

export {
  CAMSPAY_UPI_OFFLINE_PRODUCT_NAME,
  isCamspayUpiOfflineProduct,
  userLists,
  isFileExists,
  checkIfBlobExists,
  uploadFileOneByOne,
  getSecret,
  calCulateTday,
  generateRedisId,
  compareSettlement,
  compareSettlementForAmountDispute,
  calculateDateForTrans,
  updateCamsPayDetails,
  updateCamsPayDetailsAfterRecon,
  transactionCompressed,
  transactionUnCompressed,
  getAzureContainerID,
  getCamspayTransactionTable,
  getDateRangeKeepFirst,
  killOldConnections
};
