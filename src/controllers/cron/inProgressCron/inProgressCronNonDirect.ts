import pgDatabaseForReport from "../../../database/pgDatabaseForReport";
import camspayMismatchLogs from "../../../database/models/camspayMismatchLogs";
import uploadDynamicDb from '../fetchAllCamsPayTransactions/fetchAllCamsPayTransactions'
import { Client } from "pg";
import archiver from "archiver";
import nodemailer from "nodemailer";
import { Parser } from "json2csv";
import fs from "fs";
import path from "path";
import cronPrivileges from "../../../database/models/cronPrivileges";
import { createTempClientConfig } from "../../../helpers/dbConnectionHelper";
import { sendSuccessEmailWithCSV } from "../../../monitoring/sendEmail";

const { Op } = require("sequelize");

const daysOfInterval = "3 days";

const toIstDay = (value: Date | string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));

const addCalendarDays = (day: string, days: number) => {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
};

const emergencyEmail = JSON.parse(process.env.EMERGENCY_EMAIL1 || "[]");
const checkColumnNameForInprogress: string[] = JSON.parse(process.env.CHECK_COLUMN_NAME_FOR_INPROGRESS || "[]")
interface MailOptions {
  email: string;
  subject: string;
  text?: string;
  html?: string;
}

class CAMS_PAY_TRANSACTION {
  constructor() { }

  private isRunning = false;

  public start(req: any, res: any) {
    if (this.isRunning) {
      return { started: false, reason: "InProgress Direct Cron Job already running" };
    }

    this.isRunning = true;

    // Detach from request lifecycle
    setImmediate(() => this.run(req, res));

    return { started: true };
  }

  private async run(req: any, res: any) {
    const jobStarted = Date.now();
    try {
      console.log("🚀 InprogressToCaptured Non Direct job started");

      await this.execute(req, res);

      console.log(`[Non Direct] JOB finished. Total time: ${Date.now() - jobStarted} ms`);
    } catch (err: any) {
      console.error(`[Non Direct] JOB failed. Total time: ${Date.now() - jobStarted} ms`, err);

      // Send error email to prevent container crash
      try {
        if (process.env.MODE !== 'DEV') {
          await sendSuccessEmailWithCSV(
            [{
              error: err?.message || 'Unknown error',
              stack: err?.stack || 'No stack trace',
              job: 'InprogressToCaptured Non Direct',
              timestamp: new Date().toISOString()
            }],
            {
              subject: '[CRON ERROR] InprogressToCaptured Non Direct Job Failed',
              text: 'The InprogressToCaptured Non Direct cron job encountered an error. See attached CSV for details.'
            }
          );
          console.log('✅ Error email sent successfully');
        }
      } catch (emailError) {
        console.error('❌ Failed to send error email:', emailError);
      }
    } finally {
      // 🔑 CLEAR MEMORY LOCK
      this.isRunning = false;
      console.log("🧹 Job lock cleared");
    }
  }

  private async execute(req: any, res: any) {
    try {
      console.log("triggered non direct")
      const cronPrivilege = await cronPrivileges.findOne({
        attributes: ["isActive"],
        where: {
          id: 3,
        },
      });

      if (!cronPrivilege || !cronPrivilege.dataValues.isActive) {
        return res.json({
          success: false,
          message: "Cron job is not active",
        });
      }

      let getColumnName: any = [];
      //only these columns to be checked and updated
      let expectedColumns =
        checkColumnNameForInprogress.length > 0
          ? checkColumnNameForInprogress
          : await uploadDynamicDb.expectedColumns();

      if (expectedColumns.length > 0) {
        getColumnName = await this.checkTheColumnName(expectedColumns);
      }

      const columnsToSelect =
        getColumnName.length > 0 ? getColumnName : ["*"];

      //Time formatter: UTC string to SQL DB date format
      const formatUTCStringToSQL = (date: Date | string): string => {
        const d = typeof date === "string" ? new Date(date) : date;
        const pad = (n: number) => n.toString().padStart(2, "0");

        const year = d.getFullYear();
        const month = pad(d.getMonth() + 1);
        const day = pad(d.getDate());
        const hours = pad(d.getHours());
        const minutes = pad(d.getMinutes());
        const seconds = pad(d.getSeconds());

        return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;

      };
      //helper function based on trxn_status
      const conditionBasedType = async (conditionType: string) => {
        let count = 1;
        const batchSize = 20000; // adjust as needed
        let lastCreatedDate: string | null = null;
        let lastCamspayRefNo: string | null = null;

        while (true) {
          console.log("batch", count, conditionType, "data")
          const params: any[] = [];

          //condition based on column which is NULL
          let condition =
            conditionType == "TRXN_DIRECT" ? `
              settlement_type = 'Direct Credit'
              AND trxn_date > NOW() - INTERVAL '${daysOfInterval}'
            ` :
              conditionType == "CAPTURED_PAYTYPE" ? `
              trxn_status IN ('CAPTURED')
              AND (payment_type_short_name IS NULL OR payment_type_short_name = '')
              AND recon_status = 'QUEUE'
              AND trxn_date > NOW() - INTERVAL '${daysOfInterval}'
            ` :
                conditionType == "CAPTURED_SETTLEMENT" ? `
              trxn_status IN ('CAPTURED')
              AND (settlement_type IS NULL OR settlement_type = '')
              AND recon_status = 'QUEUE'
              AND trxn_date > NOW() - INTERVAL '${daysOfInterval}'
            `:
                  `
              trxn_status NOT IN ('CAPTURED')
              AND recon_status = 'QUEUE'
              AND trxn_date > NOW() - INTERVAL '${daysOfInterval}'
            `;

          const today = toIstDay(new Date());
          const windowDays = Number(String(daysOfInterval).split(" ")[0]) || 3;
          const fromDay = addCalendarDays(today, -windowDays);
          const toDay = addCalendarDays(today, 1);
          condition += `
            AND created_date >= DATE '${fromDay} 00:00:00'
            AND created_date < DATE '${toDay} 00:00:00'
          `;

          if (lastCreatedDate && lastCamspayRefNo) {
            condition += ` AND (created_date, camspay_ref_no) > ($1, $2)`;
            params.push(lastCreatedDate, lastCamspayRefNo);
          }

          const query = conditionType == 'TRXN_DIRECT' ? `
            SELECT * from reportschema."reportTransactionsNonDirect"
            WHERE ${condition}
            ORDER BY created_date, camspay_ref_no
            LIMIT ${batchSize}
          ` : `
            SELECT
              camspay_ref_no,
              trxn_date,
              settlement_type,
              table_name,
              schema_name,
              database_name,
              trxn_status,
              created_date,
              merchant_id,
              subbiller_id,
              payment_type_short_name,
              vendor_id
            FROM reportschema."reportTransactionsNonDirect"
            WHERE ${condition}
            ORDER BY created_date, camspay_ref_no
            LIMIT ${batchSize}
          `;

          const selectStarted = Date.now();
          const { rows: getInProTrans } = await pgDatabaseForReport.query(
            query,
            params
          );
          console.log(`[Non Direct] SELECT finished. Type: ${conditionType}. Time: ${Date.now() - selectStarted} ms. Rows: ${getInProTrans.length}`);

          if (!getInProTrans || getInProTrans.length === 0) {
            console.log("All transactions processed.");
            break;
          }

          //Data migration: Direct transactions data from NON-Direct to Direct transaction table.
          if (conditionType == 'TRXN_DIRECT') {
            await this.dataMigrationToDirect(getInProTrans)
            break
          } else {
            // Group by database, schema, table
            const getGroupByDB: any = {};
            for (const element of getInProTrans) {

              //for local checking
              // element.database_name = 'camspay';
              // element.schema_name = 'payment';
              // element.table_name = 'camspay_trxn_detail';
              if (!element.database_name || !element.schema_name || !element.table_name)
                continue;

              const key = `${element.database_name}-${element.schema_name}-${element.table_name}`;
              if (!getGroupByDB[key]) {
                getGroupByDB[key] = { transactions: [element] };
              } else {
                getGroupByDB[key].transactions.push(element);
              }
            }

            // Process each group
            for (const key in getGroupByDB) {
              if (getGroupByDB.hasOwnProperty(key)) {
                const [database, schema, table] = key.split("-");
                const transactions = getGroupByDB[key].transactions;

                const columnSet = new Set();
                if (Array.isArray(transactions) && transactions.length > 0) {
                  const firstRecord = transactions[0];
                  for (const field in firstRecord) columnSet.add(field);
                  getGroupByDB[key].expectedColumns = Array.from(columnSet);
                }

                //dynamic db connection
                await this.DynamicDB(
                  database,
                  schema,
                  table,
                  getGroupByDB[key].expectedColumns,
                  transactions,
                  columnsToSelect,
                  conditionType
                );
              }
            }
          }

          // Update last processed transaction
          const lastTx = getInProTrans[getInProTrans.length - 1];
          const formattedCreatedDate = formatUTCStringToSQL(lastTx.created_date);

          lastCreatedDate = formattedCreatedDate;
          lastCamspayRefNo = lastTx.camspay_ref_no;
          count++
        }
      }

      //check for Direct transactions
      console.time('DIRECT transaction data movement')
      await conditionBasedType("TRXN_DIRECT");
      console.timeEnd('DIRECT transaction data movement')

      //check for column payment type is NULL on captured transactions
      console.time('CAPTURED PAYMENT_TYPE_SHORT_NAME data')
      await conditionBasedType("CAPTURED_PAYTYPE");
      console.timeEnd('CAPTURED PAYMENT_TYPE_SHORT_NAME data')

      //check for column settlement type is NULL on captured transactions
      console.time('CAPTURED SETTLEMENT_TYPE data')
      await conditionBasedType("CAPTURED_SETTLEMENT");
      console.timeEnd('CAPTURED SETTLEMENT_TYPE data')

      //check for expected column to be updated on other than captured transactions
      console.time('INPROGRESS data')
      await conditionBasedType("INPROGRESS");
      console.timeEnd('INPROGRESS data')

    } catch (error: any) {
      console.error("Error in InprogressToCaptured execute:", error);

      // Send error email
      try {
        if (process.env.MODE !== 'DEV') {
          await sendSuccessEmailWithCSV(
            [{
              error: error?.message || 'Unknown error',
              stack: error?.stack || 'No stack trace',
              job: 'InprogressToCaptured Non Direct - Execute',
              timestamp: new Date().toISOString()
            }],
            {
              subject: '[CRON ERROR] InprogressToCaptured Non Direct Execute Failed',
              text: 'The InprogressToCaptured Non Direct execute method encountered an error. See attached CSV for details.'
            }
          );
        }
      } catch (emailError) {
        console.error('❌ Failed to send error email:', emailError);
      }

      // Re-throw to be caught by run() method
      throw error;
    }
  }
  // Main batch processing function
  InprogressToCaptured = async (req: any, res: any) => {
    try {
      const result = inProgressNonDirectTransactionCamsPay.start(req, res);

      if (!result.started) {
        return res.status(409).json({
          success: false,
          message: "InProgress Non Direct Cron Job already running",
        });
      }

      return res.status(200).json({
        success: true,
        message: "InprogressToCaptured Non Direct job started",
      });
    } catch (error: any) {
      console.error("❌ Error in InprogressToCaptured Non Direct route handler:", error);

      // Send error email
      try {
        if (process.env.MODE !== 'DEV') {
          await sendSuccessEmailWithCSV(
            [{
              error: error?.message || 'Unknown error',
              stack: error?.stack || 'No stack trace',
              job: 'InprogressToCaptured Non Direct - Route Handler',
              timestamp: new Date().toISOString()
            }],
            {
              subject: '[CRON ERROR] InprogressToCaptured Non Direct Route Handler Failed',
              text: 'The InprogressToCaptured Non Direct route handler encountered an error. See attached CSV for details.'
            }
          );
        }
      } catch (emailError) {
        console.error('❌ Failed to send error email:', emailError);
      }

      // Return error response instead of crashing
      return res.status(500).json({
        success: false,
        message: "Failed to start InprogressToCaptured Non Direct job. Error logged and email sent.",
      });
    }
  };

  dataMigrationToDirect = async (getInProTrans: any[]) => {
    const client = pgDatabaseForReport;
    try {
      await client.query('BEGIN');

      //Get matching columns between Direct & Non Direct
      const columnQuery = `
      SELECT d.column_name
      FROM information_schema.columns d
      INNER JOIN information_schema.columns nd
        ON d.column_name = nd.column_name
      WHERE d.table_schema = 'reportschema'
        AND d.table_name = 'reportTransactionsDirect'
        AND nd.table_schema = 'reportschema'
        AND nd.table_name = 'reportTransactionsNonDirect'
        AND d.is_identity = 'NO'          
        AND d.column_default IS NULL      
      ORDER BY d.ordinal_position
    `;
      const { rows } = await client.query(columnQuery);

      //skip if no data found
      if (!rows.length) {
        throw new Error('No matching columns found for Direct migration');
      }

      const columns = rows.map(r => `"${r.column_name}"`).join(', ');

      //Extract camspay_ref_no from batch (used for precise insert)
      const camspayRefNos = getInProTrans.map(tx => tx.camspay_ref_no);

      // Insert into Direct transaction table
      const insertQuery = `
      INSERT INTO reportschema."reportTransactionsDirect" (${columns})
      SELECT ${columns}
      FROM reportschema."reportTransactionsNonDirect"
      WHERE camspay_ref_no = ANY($1)
      ON CONFLICT (camspay_ref_no, created_date) DO NOTHING
 
    `;
      const insertResult = await client.query(insertQuery, [camspayRefNos]);

      //Delete only processed rows after movement
      const deleteQuery = `
      DELETE FROM reportschema."reportTransactionsNonDirect"
      WHERE camspay_ref_no = ANY($1)
    `;
      await client.query(deleteQuery, [camspayRefNos]);


      //generating processed data for logs
      let changedTrxn: any[] = []
      for (const trxn of getInProTrans) {
        changedTrxn.push({
          camspay_ref_no: trxn.camspay_ref_no,
          issues: ["migration: Data movement from Non-direct to Direct transaction table"],
          correct_data: trxn,
          mismatch_logged_at: new Date()
        });
      }

      //captured data saved in logs
      await camspayMismatchLogs.bulkCreate(changedTrxn);
      await client.query('COMMIT');
      console.log(
        `✅ Direct migration completed | Inserted: ${insertResult.rowCount}`
      );
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('❌ dataMigrationToDirect failed:', error);
      throw error;
    }
  }

  checkTheColumnName = async (expectedColumns: string[]) => {
    try {
      const schema = 'reportschema';
      const table = 'reportTransactionsNonDirect';

      // Fetch actual column names from information_schema
      const res = await pgDatabaseForReport.query(
        `SELECT column_name FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2`,
        [schema, table]
      );

      const existingColumns = res.rows.map((r: any) => r.column_name);

      // Only include expected columns that actually exist in the table
      const selectColumns = expectedColumns.filter((col) =>
        existingColumns.includes(col)
      );

      // Ensure fallback default columns are always included
      const defaultColumns = [
        'camspay_ref_no',
        'table_name',
        'schema_name',
        'database_name',
        'trxn_status'
      ];

      for (const col of defaultColumns) {
        if (!selectColumns.includes(col)) {
          selectColumns.push(col);
        }
      }

      return selectColumns;
    } catch (error) {
      throw error;
    }
  };

  checkTheInProgressTrans = async (
    client: any,
    schema: string,
    table: string,
    database: string,
    expectedColumns: string[],
    transactions: any[],
    columnsToSelect: string[],
    conditionType: string
  ) => {
    try {
      console.log("inprogress")
      // Step 1: Get existing columns
      const res = await client.query(
        `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2`,
        [schema, table]
      );

      const existingColumns = res.rows.map((r: any) => r.column_name);

      const selectColumns = columnsToSelect.filter((col) =>
        existingColumns.includes(col)
      );

      if (transactions.length === 0) {
        console.log("No transactions provided.");
        return [];
      }

      //unique key for grouped merchant,subbiller,vendor,payment type shortname
      const uniqueMasterKeys = new Map<
        string,
        {
          merchantId: string;
          subBillerId: string;
          vendorId: string;
          settlementPayType: string;
        }
      >();

      //generating key
      for (const each of transactions) {
        if (each.merchant_id && each.subbiller_id && each.vendor_id && each.payment_type_short_name) {
          const key = `${each.merchant_id}|${each.subbiller_id}|${each.vendor_id}|${each.payment_type_short_name}`;
          if (!uniqueMasterKeys.has(key)) {
            uniqueMasterKeys.set(key, {
              merchantId: each.merchant_id,
              subBillerId: each.subbiller_id,
              vendorId: each.vendor_id,
              settlementPayType: each.payment_type_short_name
            });
          }
        }
      }

      const transactionData = Array.from(uniqueMasterKeys.values())

      //fetch settlement type from 'camspay_settlement_details' table
      const settlementDetailMasterData =
        await uploadDynamicDb.getMultipleMerchantAndSubBillerDetails(
          transactionData
        );

      // Step 2: Build VALUES table (camspay_ref_no + trxn_status from input)
      const valuesPlaceholders = transactions
        .map((_, i) => `($${i * 2 + 1}, $${i * 2 + 2})`)
        .join(", ");
      const valuesParams = transactions.flatMap((tx) => [
        tx.camspay_ref_no,
        tx.trxn_status,
      ]);

      // Step 3: Query only transactions where status has changed
      const query = `
      WITH input_tx (camspay_ref_no, trxn_status) AS (
        VALUES ${valuesPlaceholders}
      )
      SELECT
        ${selectColumns.map((col) => `t."${col}"`).join(",\n        ")}
      FROM ${schema}."${table}" t
      INNER JOIN input_tx i
        ON t.camspay_ref_no = i.camspay_ref_no
       AND t.trxn_status ${conditionType === "INPROGRESS" ? "<>" : "="} i.trxn_status
    `;

      const result = await client.query(query, valuesParams);

      if (result.rows.length === 0) {
        console.log("No transactions with changed status.");
        return [];
      }

      // Step 4: Query report table ONLY for those changed camspay_ref_no
      const changedRefNos: any[] = result.rows.map((tx: any) => tx.camspay_ref_no);

      if (changedRefNos.length === 0) {
        console.log("No changed camspay_ref_no to check in report table.");
        return [];
      }


      const placeholdersReport = changedRefNos
        .map((_, i) => `$${i + 1}`)
        .join(", ");

      //condition based on trxn_status
      const batchDays = transactions
        .map((tx: any) => (tx.created_date ? toIstDay(tx.created_date) : ""))
        .filter((day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day))
        .sort();
      const dayWindow = batchDays.length
        ? `
        AND created_date >= DATE '${batchDays[0]} 00:00:00'
        AND created_date < DATE '${addCalendarDays(batchDays[batchDays.length - 1], 1)} 00:00:00'
      `
        : "";

      let condition = conditionType == "INPROGRESS" ? `
        trxn_status NOT IN ('CAPTURED')
        AND recon_status = 'QUEUE'
        AND camspay_ref_no IN (${placeholdersReport})
        ${dayWindow}
            ` : `
        trxn_status IN ('CAPTURED')
        AND recon_status = 'QUEUE'
        AND camspay_ref_no IN (${placeholdersReport})
        ${dayWindow}
              `;

      const reportQuery = `
      SELECT
        ${columnsToSelect}
      FROM reportschema."reportTransactionsNonDirect"
      WHERE ${condition}        
    `;

      const recheckStarted = Date.now();
      const { rows: getChangeTrans } = await pgDatabaseForReport.query(
        reportQuery,
        changedRefNos
      );
      console.log(`[Non Direct] RECHECK finished. Type: ${conditionType}. Time: ${Date.now() - recheckStarted} ms. Rows: ${getChangeTrans.length}`);

      if (getChangeTrans.length === 0) {
        console.log("No change transactions in report table.");
        return [];
      }

      // Step 5: Compare DB vs source
      const comparison = await this.compareTransactions(result.rows, getChangeTrans, "camspay_ref_no", settlementDetailMasterData);


      // Step 6: Update correct source transactions
      const createdDateByRef = new Map(
        transactions.map((tx: any) => {
          const day = tx.created_date ? toIstDay(tx.created_date) : "";
          return [String(tx.camspay_ref_no), day];
        })
      );
      for (const row of comparison.correctSourceData) {
        const day = createdDateByRef.get(String(row.camspay_ref_no)) ?? "";
        row.matchDay = /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
        row.matchNextDay = row.matchDay ? addCalendarDays(row.matchDay, 1) : null;
      }

      await this.updateCorrectTransactions(
        comparison.correctSourceData,
        columnsToSelect
      );

      // Step 7: Save mismatches
      const validMismatches = comparison.mismatches
        .filter((m) => m.correctData != null)
        .map(({ camspay_ref_no, issues, correctData }) => ({
          camspay_ref_no,
          issues,
          correct_data: correctData,
          mismatch_logged_at: new Date(),
        }));

      if (validMismatches.length > 0) {
        await camspayMismatchLogs.bulkCreate(validMismatches);
        // Optional: email notification
        // await this.emailProcessing(validMismatches);
      } else {
        console.log("No valid mismatches to insert.");
      }

      return result.rows;
    } catch (error) {
      console.error("Error in checkTheInProgressTrans:", error);
      throw error;
    }
  };

  compareTransactions = async (
    sourceTrans: any[],
    targetTrans: any[],
    uniqueKey: string = "camspay_ref_no",
    settlementDetailMasterData: any[]
  ): Promise<{
    mismatches: { [key: string]: any }[];
    correctSourceData: any[];
  }> => {
    const targetMap = new Map(targetTrans.map((tx) => [tx[uniqueKey], tx]));
    const compareFields = Object.keys(sourceTrans[0] || {}).filter(
      (field) => field !== uniqueKey
    );

    const mismatches: { [key: string]: any }[] = [];
    const correctSourceData: any[] = [];

    function safeISOString(date: any): string | null {
      if (!date) return null;
      const d = new Date(date);
      if (isNaN(d.getTime())) {
        console.error("Invalid date detected:", date);
        return null;
      }
      return d.toISOString();
    }
    const settlementData = settlementDetailMasterData;

    for (const src of sourceTrans) {
      const key = src[uniqueKey];
      const target = targetMap.get(key);

      // ❗ Skip if trxn_status is 'INPROGRESS'
      if (src.trxn_status === "INPROGRESS") continue;

      if (!target) {
        mismatches.push({
          [uniqueKey]: key,
          issues: ["Missing in target data"],
          correctData: src,
        });
        continue;
      }

      const issues: string[] = [];
      const correctFields: any = { [uniqueKey]: key };
      //generating key value pair from settlement detail data
      const masterMap = new Map<string, any>();
      for (const item of settlementData) {
        const key = `${item.merchant_id}|${item.subbiller_id}|${item.vendor_id}|${item.settlement_pay_type}`;
        masterMap.set(`${key}`, item);
      }
      const settlementMasterKey = `${src.merchant_id}|${src.subbiller_id}|${src.vendor_id}|${src.payment_type_short_name}`;
      //master for lookup and update on null fields
      const master = masterMap.get(settlementMasterKey);

      for (const field of compareFields) {
        const srcVal = src[field];
        const tgtVal = target[field];
        let vpaSkip = false
        if (field === "settlement_type") {
          const srcVpa = String(src.upi_payee_vpa ?? "").trim().toLowerCase();
          const tgtVpa = String(target.upi_payee_vpa ?? "").trim().toLowerCase();
          vpaSkip = srcVpa.includes("@valid") || tgtVpa.includes("@valid");
        }

        // Special handling for settlement_type
        if (field === "settlement_type" && tgtVal && !vpaSkip) {
          if (["Non Direct Credit", "Direct Credit"].includes(tgtVal)) {
            delete src[field];
            delete target[field];
            continue; // Skip mismatch check for this field
          }
        }
        //Only update if settlement type is null
        else if (field === "settlement_type" && !tgtVal && !vpaSkip) {
          // issues.push(
          //   `${field} mismatch: source=${srcVal}, target=${tgtVal}`
          // );
          issues.push(
            `migrate`
          );
          correctFields[field] = master?.settlement_type || srcVal || null; // ✅ Only include mismatched field
          continue;
        }

        const isDate =
          srcVal instanceof Date ||
          tgtVal instanceof Date ||
          (typeof srcVal === "string" && !isNaN(Date.parse(srcVal))) ||
          (typeof tgtVal === "string" && !isNaN(Date.parse(tgtVal)));

        const srcNormalized = isDate ? safeISOString(srcVal) : srcVal;
        const tgtNormalized = isDate ? safeISOString(tgtVal) : tgtVal;

        // Skip comparison if date is invalid
        if (isDate && (!srcNormalized || !tgtNormalized)) {
          console.warn(
            `Skipping ${field} for ${key} due to invalid date:`,
            { srcVal, tgtVal }
          );
          continue;
        }

        if (srcNormalized !== tgtNormalized) {
          // issues.push(
          //   `${field} mismatch: source=${srcNormalized}, target=${tgtNormalized}`
          // );
          issues.push(
            `migrate`
          );
          correctFields[field] = srcVal; // ✅ Only include mismatched field
        }
      }

      if (issues.length > 0) {
        mismatches.push({
          [uniqueKey]: key,
          issues,
          correctData: correctFields,
        });
        correctSourceData.push(correctFields);
      }
    }
    return {
      mismatches,
      correctSourceData,
    };
  };

  updateCorrectTransactions = async (
    correctSourceData: any[],
    expectedColumns: string[]
  ) => {
    const updateStarted = Date.now();
    let updatedRows = 0;
    for (const record of correctSourceData) {
      if (!record.matchDay || !record.matchNextDay) continue;
      const setClauses: string[] = [];
      const values: any[] = [];
      let idx = 1;

      for (const field of expectedColumns) {
        if (field !== "camspay_ref_no" && record[field] !== undefined) {
          let value = record[field];

          // Sanitize: convert "NULL" or "" to null
          if (value === 'NULL' || value === '') {
            value = null;
          }

          // Optional: parse date strings into actual Date objects
          if (
            typeof value === 'string' &&
            value !== null &&
            (field.toLowerCase().includes('date') || field.toLowerCase().endsWith('_at'))
          ) {
            value = new Date(value);
          }

          setClauses.push(`"${field}" = $${idx++}`);
          values.push(value);
        }
      }

      // Add camspay_ref_no for the WHERE clause
      values.push(record.camspay_ref_no);

      const updateQuery = `
      UPDATE reportschema."reportTransactionsNonDirect"
      SET ${setClauses.join(", ")}
      WHERE camspay_ref_no = $${idx}
        AND created_date >= DATE '${record.matchDay} 00:00:00'
        AND created_date < DATE '${record.matchNextDay} 00:00:00'
    `;

      await pgDatabaseForReport.query(updateQuery, values);
      updatedRows++;

    }
    console.log(`[Non Direct] UPDATE finished. Time: ${Date.now() - updateStarted} ms. Rows: ${updatedRows}`);
  };

  DynamicDB = async (
    database: string,
    schema: string,
    table: string,
    expectedColumns: string[],
    transactions: any[],
    columnsToSelect: string[],
    conditionType: string
  ) => {

    console.log("dynamic called")
    try {
      const rawDataConfig: any = process.env.rawDataConfig || "[]";
      let dbConfigs = JSON.parse(rawDataConfig);
      if (process.env.MODE !== 'DEV')
        dbConfigs = await uploadDynamicDb.runMonthlyFunction(dbConfigs)

      const dbPromises = dbConfigs.map(async (config: any) => {
        if (
          schema !== config.schema ||
          table !== config.table ||
          database !== config.database
        ) return;
        console.log('started');

        // Use centralized helper for consistent connection handling (imported at top)
        const clientConfig = createTempClientConfig(config, 10000);
        const client = new Client(clientConfig);
        console.log('started called');
        try {
          await client.connect();
          await client.query(`SET statement_timeout = 300000`); // 5 min for query execution
          await this.checkTheInProgressTrans(
            client,
            config.schema,
            config.table,
            config.database,
            expectedColumns,
            transactions,
            columnsToSelect,
            conditionType
          );
        } catch (dbError: any) {
          console.error(`Error in ${config.database}:`, {
            message: dbError.message,
            code: dbError.code,
            routine: dbError.routine,
          });
          console.log("dbError", dbError);

          throw new Error(`Failure for ${config.database}: ${dbError.message}`);
        } finally {
          await client.end();
        }
      });
      await Promise.all(dbPromises);
    } catch (error) {
      console.log(error);

      throw error;
    }
  };

  emailProcessing = async (validMismatches: any) => {
    try {
      function flattenMismatchData(mismatches: any[]) {
        return mismatches.map((entry) => ({
          camspay_ref_no: entry.camspay_ref_no,
          issues: (entry.issues || []).join("; "),
          correctData: entry.correct_data,
          ...(entry.correct_data || {}),
        }));
      }
      // Prepare flattened data for CSV
      const flattenedData = flattenMismatchData(validMismatches);

      for (let index = 0; index < emergencyEmail.length; index++) {
        const email = emergencyEmail[index];


        // Send email using your existing utility
        await this.sendSuccessEmailWithCSV(flattenedData, {
          email: email,
          subject: "CAMSPAY Mismatch Log Report",
          text: "Please find the attached CSV for mismatches found in CAMSPAY comparison.",
        });
      }
    } catch (error) {
      throw error;
    }
  };

  sendSuccessEmailWithCSV = async (
    transactions: any[],
    mailOptions: MailOptions
  ) => {
    if (!transactions || transactions.length === 0) return;

    // Step 1: Convert transactions to CSV
    const parser = new Parser();
    const csv = parser.parse(transactions);

    // Step 2: Write CSV to temp file
    const csvPath = path.join("/tmp", `transactions-${Date.now()}.csv`);
    fs.writeFileSync(csvPath, csv);

    // Step 3: Zip the CSV
    const zipPath = path.join("/tmp", `transactions-${Date.now()}.zip`);
    await new Promise<void>((resolve, reject) => {
      const output = fs.createWriteStream(zipPath);
      const archive = archiver("zip", { zlib: { level: 9 } });

      output.on("close", () => resolve());
      archive.on("error", (err) => reject(err));

      archive.pipe(output);
      archive.file(csvPath, { name: "transactions.csv" });
      archive.finalize();
    });

    // Step 4: Configure SMTP transporter
    const transporter = nodemailer.createTransport({
      host: process.env.smtphost,
      port: Number(process.env.smtpport),
      secure: false,
      auth: {
        user: process.env.smtpuser,
        pass: process.env.smtppass,
      },
      tls: {
        rejectUnauthorized: false,
      },
    });

    // Step 5: Prepare email
    const mailInfo = {
      from: process.env.smtpuser,
      to: mailOptions.email,
      subject: mailOptions.subject,
      text: mailOptions.text || "Please find the attached ZIP of matched transactions.",
      attachments: [
        {
          filename: "transactions.zip",
          path: zipPath,
        },
      ],
    };

    try {
      await transporter.sendMail(mailInfo);
      console.log("✅ Email sent successfully with ZIP attachment");
    } catch (error) {
      console.error("❌ Error sending email:", error);
    } finally {
      // Step 6: Cleanup temp files
      fs.unlinkSync(csvPath);
      fs.unlinkSync(zipPath);
    }
  };
}

const inProgressNonDirectTransactionCamsPay = new CAMS_PAY_TRANSACTION();

export default inProgressNonDirectTransactionCamsPay;
