import ErrorLog from "../../../database/models/errorLogs";
import moment from "moment";
import cronJobForGetTrans from "../../../database/models/cronJobForGetTrans";
import transactionReport from "../../utils/transactionReport";
import clientReportDb from "../../../database/pgDatabaseForReport";
const { Op } = require("sequelize");
import { Client } from "pg";
import { cronPrivileges } from "../../../database/models";
import { createTempClientConfig } from "../../../helpers/dbConnectionHelper";

const batchSize: any = Number(process.env.BATCH_SIZE) || 0;
class App {
  constructor() { }

  runMonthlyFunction = (dbConfigs: any) => {
    const getData = [];
    const today = new Date();
    const duplicate: string[] = [];
    for (let index = 0; index < dbConfigs.length; index++) {
      const element = dbConfigs[index];
      const day = today.getDate(); // 1 to 31
      const month = String(today.getMonth() + 1).padStart(2, "0"); // "05"
      const year = today.getFullYear(); // 2025
      const currentMonthYear = `${month}${year}`;

      //  if (day === 1 || day === 2)
      if (day >= 1 && day <= 10) {
        // Go to the first day of this month, then subtract one day
        const previousMonthDate = new Date(
          today.getFullYear(),
          today.getMonth(),
          0
        );
        const prevMonth = String(previousMonthDate.getMonth() + 1).padStart(
          2,
          "0"
        );
        const prevYear = previousMonthDate.getFullYear();
        const getPre = `${prevMonth}${prevYear}`;
        if (!duplicate.includes(`${element.table}_${getPre}`)) {
          getData.push({
            host: element.host,
            user: element.user,
            password: element.password,
            database: element.database,
            schema: element.schema,
            table: `${element.table}_${getPre}`,
            port: 5432,
          });
          duplicate.push(`${element.table}_${getPre}`);
        }
        // myFunction();
      }
      if (!duplicate.includes(`${element.table}_${currentMonthYear}`)) {
        getData.push({
          host: element.host,
          user: element.user,
          password: element.password,
          database: element.database,
          schema: element.schema,
          table: `${element.table}_${currentMonthYear}`,
          port: 5432,
        });
        duplicate.push(`${element.table}_${currentMonthYear}`);
      }
    }
    return getData;
  };

  callingFetch = async (req: any, res: any) => {
    try {
      const { to, from } = req.body;

      const cronPrivilege = await cronPrivileges.findOne({
        attributes: ["isActive"],
        where: {
          id: 1,
        },
      });
      if (!cronPrivilege || !cronPrivilege.dataValues.isActive) {
        return res.json({
          status: false,
          message: "Cron job is not active"
        });
      }

      const rawDataConfig: any = process.env.rawDataConfig || "[]";
      let dbConfigs = JSON.parse(rawDataConfig);

      if (!dbConfigs.length) throw new Error("No DB configs found");

      const withRetry = async (fn: () => Promise<any>, retries = 3) => {
        try {
          return await fn();
        } catch (err: any) {
          if (err.code === "40001" && retries > 0) {
            console.warn("Retrying due to replica conflict...");
            await new Promise((resolve) => setTimeout(resolve, 1000));
            return withRetry(fn, retries - 1);
          }
          throw err;
        }
      };
      if (process.env.MODE !== 'DEV')
        dbConfigs = this.runMonthlyFunction(dbConfigs)

      // Using imported createTempClientConfig from top of file
      
      const dbPromises = dbConfigs.map(async (config: any) => {
        // Use centralized helper for consistent connection handling
        const clientConfig = createTempClientConfig(config, 10000);
        const client = new Client(clientConfig);

        try {
          await client.connect();
          await client.query(`SET statement_timeout = 300000`); // 5 min for query execution
          return await withRetry(() =>
            this.fetchAllTransactions(
              client,
              config.schema,
              config.table,
              config.database
            )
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
      res.json({ status: true, message: "Successfully retrieved data." });
    } catch (error: any) {
      console.error(error);
      res.status(500).json({ status: false, message: error.message });
    }
  };

  fetchAllTransactions = async (
    client: any,
    schema: string,
    table: string,
    database: string
  ) => {
    console.log("🚀 Cron job started!");

    const startDate = "2025-01-31T00:02:00.000Z";
    const endDate = "2025-03-03T02:12:00.000Z";

    let lastTransactionDate: string | null = null;
    let lastTransRefNo: string | null = null;
    let skipCount = 0;
    let totalProcessed = 0;
    let executionTime: any = "";
    let getErrorMessage = "";

    const startOfToday = moment.utc().startOf("day").toDate(); // 00:00:00 UTC
    const endOfToday = moment.utc().endOf("day").toDate(); // 23:59:59 UTC

    let ignoreMultiTaskAtSame: any = await cronJobForGetTrans.findOne({
      where: {
        status: { [Op.in]: ["Failed", "In Progress", "Completed"] },
        db_name: database,
        schema_name: schema,
        table_name: table,
        // lastTransactionDate: { [Op.ne]: null },
        lastTransRefNo: {
          [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: "" }],
        },
      },
      order: [["createdAt", "DESC"]],
      raw: true,
    });



    // if (ignoreMultiTaskAtSame) {

    //   const getIgnoreDate = await this.ignoreMultiTaskAtSame(
    //     ignoreMultiTaskAtSame.lastTransRefNo || "",
    //     ignoreMultiTaskAtSame.db_name,
    //     ignoreMultiTaskAtSame.schema_name,
    //     ignoreMultiTaskAtSame.table_name
    //   ); 
    //   console.log(getIgnoreDate,'getIgnoreDate ..')

    //   if (!getIgnoreDate) return;

    //   console.log('process :',{
    //     status:getIgnoreDate,
    //     db_name:ignoreMultiTaskAtSame.db_name,
    //     schema_name: ignoreMultiTaskAtSame.schema_name,
    //     table_name :ignoreMultiTaskAtSame.table_name
    //   });
    // }

    let jobEntry: any = await cronJobForGetTrans.findOne({
      where: {
        status: { [Op.in]: ["Failed", "In Progress", "Completed"] },
        db_name: database,
        schema_name: schema,
        table_name: table,
        // lastTransactionDate: { [Op.ne]: null },
        lastTransactionDate: {
          [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: "" }],
        },
        createdAt: {
          [Op.gte]: startOfToday,
          [Op.lte]: endOfToday,
        },
      },
      order: [["createdAt", "DESC"]],
      raw: false,
    });

    // If a record exists, retrieve the last transaction details
    if (jobEntry) {
      executionTime = jobEntry.executionTime || "";
      lastTransactionDate = jobEntry.lastTransactionDate;
      lastTransRefNo = jobEntry.lastTransRefNo;
      skipCount = jobEntry.skipCount || 0;
      totalProcessed = jobEntry.totalCount || 0;
      await jobEntry.update({
        status: "In Progress",
        errorMessage: "",
        executionTime,
        batchSize: batchSize,
        totalCount: totalProcessed,
        skipCount,
        lastTransRefNo,
        lastTransactionDate,
      });
    } else {
      console.log("🆕 Creating new job entry");

      const getData: any = await cronJobForGetTrans.findOne({
        where: {
          status: { [Op.in]: ["Failed", "In Progress", "Completed"] },
          db_name: database,
          schema_name: schema,
          table_name: table,
          // lastTransactionDate: { [Op.ne]: null },
          lastTransactionDate: {
            [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: "" }],
          },
        },
        order: [["createdAt", "DESC"]],
        raw: false,
      });

      if (getData) {
        lastTransactionDate = getData.lastTransactionDate;
        lastTransRefNo = getData.lastTransRefNo;
      }
      jobEntry = await cronJobForGetTrans.create({
        status: "In Progress",
        executionTime,
        totalCount: 0,
        batchSize: batchSize,
        startDate,
        endDate,
        db_name: database, // Corrected from dbName → db_name
        schema_name: schema, // Corrected from schemaName → schema_name
        table_name: table,
      });
    }

    try {
      let count = 0;
      const startTimeInput = new Date(); // now
      let getPriCount = executionTime == "" ? false : true;
      let getCurrentTime: any;
      while (true) {
        await jobEntry.update({
          status: "In Progress",
        });

        const transactions = await this.getTransactionsByDate(
          //   startDate,
          //   endDate,
          lastTransactionDate,
          lastTransRefNo,
          batchSize,
          client,
          schema,
          table,
          database,
          (err: any) => {
            getErrorMessage = err;
          }
        );

        if (transactions.length === 0) {
          console.log("✅ No more transactions to fetch.");
          break;
        }

        // Testing purpose only
        // if (count === 1) {
        //   console.log("✅ No more transactions to fetch.");
        //   break;
        // }
        // count++;



        // Upload transactions
        const uploadResult: any =
          await transactionReport.uploadTransactionDetailsIntoXoxo(
            transactions
          );

        console.log("Upload result:", uploadResult);
        skipCount += uploadResult.failed;
        totalProcessed += Math.abs(transactions.length - uploadResult.failed);

        if (uploadResult.failed == transactions.length) {
          // console.log("✅  forced cancel ");
          getErrorMessage = `forced cancel because it was tracked in loop . `;
          break;
        }

        const utcDate = new Date(
          transactions[transactions.length - 1].created_date
        );
        const istOffsetMs = 0;
        const istDate = new Date(utcDate.getTime() + istOffsetMs);

        const formatted = istDate
          .toISOString()
          .replace("T", " ")
          .substring(0, 19);

        lastTransactionDate = formatted;

        lastTransRefNo = transactions[transactions.length - 1].camspay_ref_no;

        console.log("LastTransaction ..", {
          transactionsDate: transactions[transactions.length - 1].created_date,
          lastTransRefNo,
          lastTransactionDate,
          getCurrentTime,
        });

        // end of the process time
        const endTimeInput = new Date();
        getCurrentTime = await this.calculateProcessTime(
          startTimeInput,
          endTimeInput
        );
        if (getPriCount) {
          executionTime = this.calCulatePreProcessTimeAndCurrent(
            getCurrentTime,
            executionTime
          );
          getCurrentTime = this.calCulatePreProcessTimeAndCurrent(
            getCurrentTime,
            executionTime
          );

          getPriCount = false;
        }

        await jobEntry.update({
          status: "In Progress",
          totalCount: totalProcessed,
          skipCount,
          executionTime: getCurrentTime,
          lastTransRefNo,
          lastTransactionDate,
        });
      }
      if (executionTime !== "" && !getPriCount)
        executionTime = this.calCulatePreProcessTimeAndCurrent(
          getCurrentTime,
          executionTime
        );
      // else executionTime = getCurrentTime


      // Update job entry with results
      await jobEntry.update({
        status: "Completed",
        errorMessage: getErrorMessage,
        executionTime: getCurrentTime == "" ? executionTime : getCurrentTime,
        totalCount: totalProcessed,
        lastTransRefNo,
        lastTransactionDate,
        skipCount,
      });
    } catch (error: any) {
      console.error("🚨 Error in cron job:", error.message);

      await jobEntry.update({
        status: "Failed",
        errorMessage: error.message,
        executionTime,
        totalCount: totalProcessed,
        lastTransRefNo,
        lastTransactionDate,
        skipCount,
      });

      await this.logError("fetchAllTransactions", error.message, 0, null, null);
    }
  };

  ignoreMultiTaskAtSame = async (
    lastTransactionDate: any,
    database_name: string,
    schema_name: string,
    table_name: string
  ): Promise<boolean> => {
    try {
      const delay = (ms: number) => new Promise((res) => setTimeout(res, ms));
      let firstRefNo: string | undefined = undefined;
      let stableCount = 0;

      for (let i = 0; i < 4; i++) {
        if (i > 0) await delay(10000); // wait 10 seconds between checks

        const { rows: getData } = await clientReportDb.query(
          `
          SELECT "camspay_ref_no"
          FROM reportschema."reportTransactionsNonDirect"
          WHERE "database_name" = $1
            AND "schema_name" = $2
            AND "table_name" = $3
          ORDER BY "trxn_date" DESC , "camspay_ref_no" DESC
          LIMIT 1;
          `,
          [database_name, schema_name, table_name]
        );

        const currentRef = getData[0]?.camspay_ref_no;

        console.log(`Check #${i + 1}:`, currentRef);

        if (i === 0) {
          firstRefNo = currentRef;
          stableCount++;
        } else {
          if (currentRef === firstRefNo) {
            stableCount++;
          }
        }
      }

      return stableCount === 4;
    } catch (error) {
      console.error("ignoreMultiTaskAtSame error:", error);
      throw error;
    }
  };

  async getTransactionsByDate(
    lastTransactionDate: any,
    lastTransRefNo: string | null,
    batchSize: number,
    client: any,
    schema: string,
    table: string,
    database: string,
    callBack: any
  ): Promise<any[]> {
    try {
      console.log(
        `Fetching transactions after last reference: ${lastTransRefNo} and ${lastTransactionDate}, Table: ${table}, Schema: ${schema}`
      );

      // Step 1: Define all expected columns including new ones

      const expectedColumns = await this.expectedColumns()

      // Step 2: Get existing columns in the table
      const res = await client.query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2`,
        [schema, table]
      );
      const existingColumns = res.rows.map((r: any) => r.column_name);

      // Step 3: Build the SELECT clause
      const selectColumns = [
        `'${database}' AS database_name`,
        `'${schema}' AS schema_name`,
        `'${table}' AS table_name`,
      ];

      for (const col of expectedColumns) {
        if (existingColumns.includes(col)) {
          selectColumns.push(col);
        } else {
          selectColumns.push(`NULL AS ${col}`);
        }
      }

      // Step 4: Build the final query
      let query = `
      SELECT 
        ${selectColumns.join(",\n        ")}
      FROM ${schema}."${table}"
      WHERE 1=1
    `;

      let params: any[] = [];
      let paramIndex = 1;



      // ✅ Composite cursor (skip if first run)
      // if (lastTransactionDate && lastTransRefNo) {
      //   query += ` AND (created_date, camspay_ref_no) > ($${paramIndex}, $${paramIndex + 1})`;
      //   params.push(lastTransactionDate, lastTransRefNo);
      //   paramIndex += 2;
      // }
      // ✅ Composite cursor (skip if first run)
      if (lastTransactionDate) {
        query += ` AND (created_date) >= ($${paramIndex})`;
        params.push(lastTransactionDate);
        paramIndex++;
      }

      // ✅ Step 4.1: Read and validate interval from .env
      const allowedIntervalsEnv =
        process.env.ALLOWED_TRXN_INTERVALS || "1 hour";
      const allowedIntervals = allowedIntervalsEnv
        .split(",")
        .map((i) => i.trim());
      const trxTimeFilter = allowedIntervals.includes(
        process.env.TRXN_TIME_FILTER || ""
      )
        ? process.env.TRXN_TIME_FILTER
        : "1 hour";


      query += ` AND created_date IS NOT NULL AND created_date < NOW() - INTERVAL '${trxTimeFilter}'`;


      query += ` ORDER BY created_date ASC LIMIT $${paramIndex}`;
      params.push(batchSize);


      // Step 5: Execute query
      const transactions = await client.query(query, params);
      console.log(`Transactions found: ${transactions.rows.length}`);
      return transactions.rows;
    } catch (error: any) {
      callBack(error.message);
      console.error("Error fetching transactions:", error.message);
      return [];
    }
  }

  async logError(
    jobName: string,
    errorMessage: string,
    failedCount: number,
    lastTransactionDate: string | null,
    lastTransRefNo: string | null
  ): Promise<void> {
    try {
      console.log(
        jobName,
        errorMessage,
        failedCount,
        lastTransactionDate,
        lastTransRefNo,
        new Date()
      );
      await ErrorLog.create({
        job_name: jobName,
        error_message: errorMessage,
        failed_count: failedCount,
        last_trxn_date: lastTransactionDate,
        last_transaction_ref_no: lastTransRefNo,
        created_at: new Date(),
      });
    } catch (logError) {
      console.error("🚨 Failed to log error:", logError);
    }
  }

  calCulatePreProcessTimeAndCurrent = (time1: string, time2: string) => {
    const dayjs = require("dayjs");
    const duration = require("dayjs/plugin/duration");
    dayjs.extend(duration);

    // Parse "1 hour 30 minutes", "10 minutes", "12.5 seconds", etc.
    function parseFlexibleTimeString(str: any) {
      const regex = /([\d.]+)\s*(seconds?|minutes?|hours?)/gi;
      let totalMilliseconds = 0;
      let match;

      while ((match = regex.exec(str)) !== null) {
        const value = parseFloat(match[1]);
        const unit = match[2].toLowerCase();

        switch (unit) {
          case "second":
          case "seconds":
            totalMilliseconds += dayjs
              .duration(value, "seconds")
              .asMilliseconds();
            break;
          case "minute":
          case "minutes":
            totalMilliseconds += dayjs
              .duration(value, "minutes")
              .asMilliseconds();
            break;
          case "hour":
          case "hours":
            totalMilliseconds += dayjs
              .duration(value, "hours")
              .asMilliseconds();
            break;
        }
      }

      return dayjs.duration(totalMilliseconds);
    }
    // Format to "H:MM:SS"
    function formatToHMS(duration: any) {
      const totalSeconds = Math.floor(duration.asSeconds());
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      const seconds = totalSeconds % 60;

      return `${hours}:${minutes.toString().padStart(2, "0")}:${seconds
        .toString()
        .padStart(2, "0")}`;
    }
    function formatToWords(duration: any) {
      const totalSeconds = Math.floor(duration.asSeconds());
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      const seconds = totalSeconds % 60;

      const parts = [];
      if (hours > 0) parts.push(`${hours} hour${hours > 1 ? "s" : ""}`);
      if (minutes > 0) parts.push(`${minutes} minute${minutes > 1 ? "s" : ""}`);
      if (seconds > 0) parts.push(`${seconds} second${seconds > 1 ? "s" : ""}`);

      return parts.join(" ");
    }

    const duration1 = parseFlexibleTimeString(time1);
    const duration2 = parseFlexibleTimeString(time2);

    const totalDuration = dayjs.duration(
      duration1.asMilliseconds() + duration2.asMilliseconds()
    );

    // Outputs
    const hmsFormat = formatToHMS(totalDuration); // "1:40:12"
    const wordFormat = formatToWords(totalDuration);
    console.log("⏱ Clock Format:", hmsFormat);
    console.log("📝 Word Format:", wordFormat);
    return wordFormat;
  };

  calculateProcessTime = (startTimeInput: any, endTimeInput: any) => {
    // Convert to moment objects
    const start = moment(startTimeInput);
    const end = moment(endTimeInput);

    // Calculate duration
    const duration = moment.duration(end.diff(start));

    // Format functions as before
    function formatToHMS(duration: any) {
      const hours = Math.floor(duration.asHours());
      const minutes = duration.minutes().toString().padStart(2, "0");
      const seconds = duration.seconds().toString().padStart(2, "0");
      return `${hours}:${minutes}:${seconds}`;
    }

    function formatToWords(duration: any) {
      const hours = Math.floor(duration.asHours());
      const minutes = duration.minutes();
      const seconds = duration.seconds();

      const parts = [];
      if (hours > 0) parts.push(`${hours} hour${hours !== 1 ? "s" : ""}`);
      if (minutes > 0)
        parts.push(`${minutes} minute${minutes !== 1 ? "s" : ""}`);
      if (seconds > 0)
        parts.push(`${seconds} second${seconds !== 1 ? "s" : ""}`);

      return parts.join(" ");
    }

    // Outputs
    console.log("⏱ Clock Format:", formatToHMS(duration));
    console.log("📝 Word Format:", formatToWords(duration));
    return formatToWords(duration);
  };

  expectedColumns = () => [
    "merchant_id",
    "subbiller_id",
    "camspay_ref_no",
    "customer_ref_no",
    "trxn_no",
    "amount",
    "request_date",
    "application_name",
    "device_type",
    "cust_id",
    "cust_name",
    "payment_type_short_name",
    "bank_code",
    "bank_name",
    "account_no",
    "trxn_status",
    "trxn_date",
    "trxn_ref_no",
    "refund_amount",
    "refund_status",
    "refund_by",
    "refund_date",
    "refund_response",
    "settlement_date",
    "settlement_amount",
    "settlement_by",
    "vendor_id",
    "bank_trxn_no",
    "vendor_trxn_no",
    "refund_ref_no",
    "settlement_type",
    "settlement_bank",
    "card_network",
    "upi_approved_ifsc",
    "amc_code",
    "status_check",
    "folio",
    "ifsc",
    "scheme_name",
    "scheme_type",
    "scheme_code",
    "payout_status",
    "payout_ref_no",
    "vpa",
    "scheme_amount",
    "trxn_note",
    "surchargeamount",
    "tax_amount",
    "created_date",
    "upi_payer_vpa",
    "acc_holder_name",
    "mandate_ref_no",
    "umn",
    "upi_payee_vpa",
    "sub_paytype",
    "card_region",
    "card_subtypecategory"
  ];

  getMultipleMerchantAndSubBillerDetails = async (
    merchantSubBillerList: { merchantId: string; subBillerId: string, vendorId: string, settlementPayType: string }[]
  ) => {
    try {
      const rawDataConfig: any = process.env.CAMS_MASTER || '[]';
      const dbConfigs = JSON.parse(rawDataConfig);
      if (!dbConfigs.length) throw new Error('No DB configs found');

      const withRetry = async (fn: () => Promise<any>, retries = 3) => {
        try {
          return await fn();
        } catch (err: any) {
          if (err.code === '40001' && retries > 0) {
            console.warn('Retrying due to replica conflict...');
            await new Promise((resolve) => setTimeout(resolve, 1000));
            return withRetry(fn, retries - 1);
          }
          throw err;
        }
      };

      const dbPromises = dbConfigs.map(async (config: any) => {
        // Use centralized helper for consistent connection handling
        const { Client } = require('pg');
        
        const clientConfig = createTempClientConfig(config, 10000);
        const client = new Client(clientConfig);

        try {
          await client.connect();
          await client.query(`SET statement_timeout = 60000`);

          if (merchantSubBillerList.length === 0) return [];

          // Prepare WHERE clause using VALUES
          const valuesList = merchantSubBillerList
            .map(({ merchantId, subBillerId, vendorId, settlementPayType }) =>
              `('${merchantId}', '${subBillerId}', '${vendorId}', '${settlementPayType}')`
            )
            .join(',');


          const query = `
  SELECT 
    merchant_id,
    subbiller_id,
    sub_biller_name,
    pg_merchant_id,
    vendor_id,
    settlement_pay_type,
    settlement_type
  FROM ${config.schema}.${config.table}
  WHERE (merchant_id, subbiller_id, vendor_id, settlement_pay_type) IN (${valuesList})
    AND active_state = 'Y';
`;

          const result = await withRetry(() => client.query(query));
          return result.rows;
        } catch (dbError: any) {
          console.error(`Error in ${config.database}:`, {
            message: dbError.message,
            code: dbError.code,
            routine: dbError.routine,
          });
          throw new Error(`Failure for ${config.database}: ${dbError.message}`);
        } finally {
          await client.end();
        }
      });

      const allResults = await Promise.allSettled(dbPromises);
      const successfulResults = allResults
        .filter(res => res.status === 'fulfilled')
        .map((res: any) => res.value)
        .flat();

      return successfulResults;
    } catch (error) {
      console.error("Fatal error in getMultipleMerchantAndSubBillerDetails:", error);
      throw error;
    }
  };

  getAmcCodeForSourceTable = async (
    getCamspayFerNo: Map<string, { camspay_ref_no: string }>,
    formattedMinDate: string
  ) => {
    try {
      const camspayRefArray = Array.from(getCamspayFerNo.values()).map(item => item.camspay_ref_no);
      if (!camspayRefArray.length) return { getCamspayFerNo: Object.fromEntries(getCamspayFerNo) };

      const rawDataConfig: any = process.env.AMC_CODE || '[]';
      const dbConfigs = JSON.parse(rawDataConfig);
      if (!dbConfigs.length) throw new Error('No DB configs found');

      const withRetry = async (fn: () => Promise<any>, retries = 3): Promise<any> => {
        try {
          return await fn();
        } catch (err: any) {
          if (err.code === '40001' && retries > 0) {
            console.warn('Retrying due to replica conflict...');
            await new Promise(resolve => setTimeout(resolve, 1000));
            return withRetry(fn, retries - 1);
          }
          throw err;
        }
      };

      // ✅ Get current timestamp (to cover up to now)
      const currentDate = new Date();
      const options: Intl.DateTimeFormatOptions = {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      };

      // Format date components manually
      const parts = new Intl.DateTimeFormat('en-CA', options).formatToParts(currentDate);
      const getPart = (type: string) => parts.find(p => p.type === type)?.value || '00';

      const formattedNow = `${getPart('year')}-${getPart('month')}-${getPart('day')} ${getPart('hour')}:${getPart('minute')}:${getPart('second')}`;


      for (const config of dbConfigs) {
        // Use centralized helper for consistent connection handling
        const { Client } = require('pg');
        
        const clientConfig = createTempClientConfig(config, 10000);
        const client = new Client(clientConfig);

        try {
          await client.connect();
          await client.query(`SET statement_timeout = 60000`);

          const placeholders = camspayRefArray.map((_, i) => `$${i + 1}`).join(',');
          const query = `
          SELECT 
            camspay_ref_no,
            amc_code,
            folio,
            scheme_type,
            scheme_code,
            scheme_name,
            scheme_amount
          FROM ${config.schema}.${config.table}
          WHERE camspay_ref_no IN (${placeholders})
          AND entry_date BETWEEN $${camspayRefArray.length + 1} AND $${camspayRefArray.length + 2}
        `;

          const params = [...camspayRefArray, formattedMinDate, formattedNow];
          const result = await withRetry(() => client.query(query, params));

          if (result.rows.length) {
            result.rows.forEach((row: any) => {
              getCamspayFerNo.set(row.camspay_ref_no, row);
            });
          }

        } catch (dbError: any) {
          console.error(`Error in ${config.database}:`, dbError.message);
        } finally {
          await client.end();
        }
      }

      return { getCamspayFerNo: Object.fromEntries(getCamspayFerNo) };

    } catch (error) {
      console.error("Fatal error in getAmcCodeForSourceTable:", error);
      throw error;
    }
  };

}

const reconTransaction = new App();

export default reconTransaction;
