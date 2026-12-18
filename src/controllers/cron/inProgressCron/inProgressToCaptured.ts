
import pgDatabaseForReport from "../../../database/pgDatabaseForReport";
import camspayMismatchLogs from "../../../database/models/camspayMismatchLogs";
import uploadDynamicDb from '../fetchAllCamsPayTransactions/fetchAllCamsPayTransactions'
import { Client } from "pg";
import archiver from "archiver";
import nodemailer from "nodemailer";
import { Parser } from "json2csv";
import fs from "fs";
import path from "path";
import { cronPrivileges } from "../../../database/models";
import { createTempClientConfig } from "../../../helpers/dbConnectionHelper";

const { Op } = require("sequelize");

const daysOfInterval = "3 days";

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
  // Main batch processing function
  InprogressToCaptured = async (req: any, res: any) => {
    try {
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
      let expectedColumns =
        checkColumnNameForInprogress.length > 0
          ? checkColumnNameForInprogress
          : await uploadDynamicDb.expectedColumns();

      if (expectedColumns.length > 0) {
        getColumnName = await this.checkTheColumnName(expectedColumns);
      }

      // const columnsToSelect =
      //   getColumnName.length > 0 ? getColumnName.join(", ") : "*";
      const columnsToSelect =
        getColumnName.length > 0 ? getColumnName : ["*"];

      const batchSize = 20000; // adjust as needed
      let lastCreatedDate: string | null = null;
      let lastCamspayRefNo: string | null = null;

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
      while (true) {
        const params: any[] = [];
        let condition = `
        trxn_status NOT IN ('CAPTURED')
        AND recon_status = 'QUEUE'
        AND trxn_date > NOW() - INTERVAL '${daysOfInterval}'
      `;

        if (lastCreatedDate && lastCamspayRefNo) {
          condition += ` AND (created_date, camspay_ref_no) > ($1, $2)`;
          params.push(lastCreatedDate, lastCamspayRefNo);
        }

        const query = `
        SELECT
          camspay_ref_no,
          -- payment_type_short_name,
          trxn_date,
          -- settlement_type,
          table_name,
          schema_name,
          database_name,
          trxn_status,
          created_date
        FROM reportschema."reportTransactionsNonDirect"
        WHERE ${condition}
        ORDER BY created_date, camspay_ref_no
        LIMIT ${batchSize}
      `;

        const { rows: getInProTrans } = await pgDatabaseForReport.query(
          query,
          params
        );

        if (!getInProTrans || getInProTrans.length === 0) {
          console.log("All transactions processed.");
          break;
        }

        // Group by database, schema, table
        const getGroupByDB: any = {};
        for (const element of getInProTrans) {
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

            await this.DynamicDB(
              database,
              schema,
              table,
              getGroupByDB[key].expectedColumns,
              transactions,
              columnsToSelect
            );
          }
        }

        // Update last processed transaction
        const lastTx = getInProTrans[getInProTrans.length - 1];
        const formattedCreatedDate = formatUTCStringToSQL(lastTx.created_date);

        lastCreatedDate = formattedCreatedDate;
        lastCamspayRefNo = lastTx.camspay_ref_no;


      }

      return res.json({
        success: true,
        message: "Transactions processed successfully in incremental batches.",
      });
    } catch (error: any) {
      console.error("Error in InprogressToCaptured:", error);
      return res.status(500).json({
        success: false,
        message: "Internal Server Error",
        error: error.message,
      });
    }
  };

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
    columnsToSelect: string[]
  ) => {
    try {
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
       AND t.trxn_status <> i.trxn_status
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

      const reportQuery = `
      SELECT
        ${columnsToSelect}
      FROM reportschema."reportTransactionsNonDirect"
      WHERE
        trxn_status NOT IN ('CAPTURED')
        AND recon_status = 'QUEUE'
        AND camspay_ref_no IN (${placeholdersReport})
    `;

      const { rows: getChangeTrans } = await pgDatabaseForReport.query(
        reportQuery,
        changedRefNos
      );

      if (getChangeTrans.length === 0) {
        console.log("No change transactions in report table.");
        return [];
      }

      // Step 5: Compare DB vs source
      const comparison = this.compareTransactions(result.rows, getChangeTrans);


      // Step 6: Update correct source transactions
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

  compareTransactions = (
    sourceTrans: any[],
    targetTrans: any[],
    uniqueKey: string = "camspay_ref_no"
  ): {
    mismatches: { [key: string]: any }[];
    correctSourceData: any[];
  } => {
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

      for (const field of compareFields) {
        const srcVal = src[field];
        const tgtVal = target[field];

        // Special handling for settlement_type
        if (field === "settlement_type" && tgtVal) {
          if (["Non Direct Credit", "Direct Credit"].includes(tgtVal)) {
            delete src[field];
            delete target[field];
            continue; // Skip mismatch check for this field
          }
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
          issues.push(
            `${field} mismatch: source=${srcNormalized}, target=${tgtNormalized}`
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
    for (const record of correctSourceData) {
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
    `;

      await pgDatabaseForReport.query(updateQuery, values);

    }
  };

  DynamicDB = async (
    database: string,
    schema: string,
    table: string,
    expectedColumns: string[],
    transactions: any[],
    columnsToSelect: string[]
  ) => {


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
        )
          return;
        // Use centralized helper for consistent connection handling (imported at top)
        
        const clientConfig = createTempClientConfig(config, 10000);
        const client = new Client(clientConfig);;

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
            columnsToSelect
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

const camsPay = new CAMS_PAY_TRANSACTION();

export default camsPay;
