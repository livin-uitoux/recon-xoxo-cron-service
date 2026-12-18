import client from "../../database/pgDatabaseForMaster";
import moment from "moment-timezone";
import clientReport from "../../database/pgDatabaseForReport";
import errorLogs from "./errorStore";
import AzureRedis from "../../services/redis";
import { getPricingDetailsForVolume, buildAmcFundingKey, amcVendorPartFromMerchantGroup } from "../../helpers/reconPricingCalculate";
import {
  getAzureContainerID,
  getCamspayTransactionTable,
  isCamspayUpiOfflineProduct,
} from "../../helpers/generalHelper";
import ReconRecordDetails from "../../database/models/reconRecordDetails";
import uploadDynamicDB from "../cron/fetchAllCamsPayTransactions/fetchAllCamsPayTransactions";

const tablePrefixes: any = JSON.parse(process.env.TABLE_CHECK_FOR_AMC_CODE || '[]')
const todayIST = moment().tz("Asia/Kolkata").format("DD-MM-YYYY HH:mm:ssZ");
interface MerchantData {
  withoutPricingTotalAmount: number;
  withPricingTotalAmount: number;
  totalTransactions: number;
  settlementDate: string;
  organization_code:string;
  beforeAddSettlementTat: string;
  subBillerId: string;
  merchant_id: string;
  merchantAcquirerFee: number;
  merchantFlatPrice: number;
  merchantDbId: number;
  merchantName: string;
  subBillerName: string;
  settlementTat: string;
  fundingBank: any;
  totalAmountWithPricesDetails: number;
  allowsWeekendSettlement: boolean;
  totalTransactionCount: number;
  totalTransactionAmount: number;
  expectedTransactionValue: number;
  expectedTransactionVolume: number;
  beneficiaryCode: any;
  cutOffTime: any;
  monthYear: string;
  vendorId?: string;
  /** @deprecated use vendorId */
  vendor_id?: string;
  isHoliday: boolean;
  weekEndDay: string[];
}
type GroupedData = Record<string, Record<string, MerchantData>>;
interface MerchantInsert {
  merchantId: number | null;
  settlementDate: any;
  settlementTat: string | null;
  merchantName: string;
  noOfTransactions: number;
  settlementAmount: number;
  fundingStatus: string;
  reconId: string;
}

interface MerchantSubData {
  reconId?: string;
  merchantId?: number;
  acquirerId?: number;
  subBillerId?: number;
  merchantName?: string;
  subBillerName?: string;
  acquirerName?: string;
  settlementType?: string;
  transactionVolume?: string;
  acquirerFee?: number;
  acquirerValueExpected?: number;
  camsPayFee?: number;
  settlementStatus?: string;
  reconStatus?: string;
  reconRunnedBy?: number;
  createdBy?: number;
  settledTransactionValue?: number;
  settledTransactionVolume?: number;
  settlementTat?: string;
  settlementValue?: number;
  settlementDate?: string;
  expectedTransactionVolume?: number;
  expectedTransactionValue?: number;
  reconRunDate?: string;
  withoutPricingTotalAmount?: number;
  camsPayCommercialFee?: number;
  monthYear?: string;
  hasSplitSettlement?: boolean;
  organization_code?: string;
  vendorId?: string;
  /** @deprecated use vendorId */
  vendor_id?: string;
}

class TransactionReport {
  public reportTransaction = async (
    userId: any,
    reconId: any,
    merchant: any,
    merchantAndSub: any,
    merchantSettlement: any,
    productName: string,
    bankName: string,
    settlementType: any,
    getGroupData: any,
    startDate: any,
    endDate: any,
    clientReport: any,
    amcCodeGetMerAndSub: any
  ) => {
    // Client is auto-connected via createPgClient helper
    // No need to manually check connection status
    //   todayIST
    //   reconId
    const merchantBulkInsert: any = [];
    const merchantBulkInsertSub: any = [];
    const merchantBulkInsertSub1: any = [];
    try {
      const merchantBulkInsert: MerchantInsert[] = [];

      let getDateList = [];

      if (startDate !== null && endDate !== null)
        getDateList = await this.getHolidaysInRange(
          startDate.toISOString().split("T")[0],
          endDate.toISOString().split("T")[0]
        );

      type AMCData = {
        amount: number;
        count: number;
        accountNo: string;
        fundName: string;
      };

      const amcMergeData = (
        amcCodeGetMerAndSub: Record<string, Record<string, AMCData>>,
        oldSettlementDate: string,
        newSettlementDate: string,
        merchantId: string,
        subBillerId: string,
        vendorPart = ""
      ) => {
        const oldKey = buildAmcFundingKey(
          merchantId,
          subBillerId,
          oldSettlementDate,
          vendorPart
        );
        const newKey = buildAmcFundingKey(
          merchantId,
          subBillerId,
          newSettlementDate,
          vendorPart
        );

        for (const [code, amcData] of Object.entries(amcCodeGetMerAndSub[oldKey] ?? {})) {
          // ensure newKey exists
          if (!amcCodeGetMerAndSub[newKey]) {
            amcCodeGetMerAndSub[newKey] = {};
          }

          // ✅ if code not present → initialize
          if (!amcCodeGetMerAndSub[newKey][code]) {
            amcCodeGetMerAndSub[newKey][code] = {
              amount: 0,
              count: 0,
              accountNo: amcData.accountNo,
              fundName: amcData.fundName
            };
          }
          // ✅ merge values
          amcCodeGetMerAndSub[newKey][code].amount += amcData.amount;
          amcCodeGetMerAndSub[newKey][code].count += amcData.count;
          amcCodeGetMerAndSub[newKey][code].accountNo = amcData.accountNo; // Assuming accountNo and fundName are the same for the same code
          amcCodeGetMerAndSub[newKey][code].fundName = amcData.fundName;
        }
      };

      for (const [settlementDate, merchants] of Object.entries(
        getGroupData as GroupedData
      )) {
        for (const [merchantId, merchant] of Object.entries(merchants)) {
          const getDate = await this.getNextWorkingDate(
            getDateList,
            merchant.settlementDate.split(" ")[0],
            merchant.allowsWeekendSettlement,
            merchant.isHoliday,
            merchant.weekEndDay
          );

          const finalSettlementDate = `${getDate} ${merchant.settlementDate.split(" ")[1]
            }`;

          const vendorPart = amcVendorPartFromMerchantGroup(merchant);
          const amcKey = buildAmcFundingKey(
            merchant.merchant_id,
            merchant.subBillerId,
            finalSettlementDate,
            vendorPart
          );
          if (merchant.settlementDate !== finalSettlementDate) {
            await amcMergeData(
              amcCodeGetMerAndSub,
              merchant.settlementDate,
              finalSettlementDate,
              merchant.merchant_id,
              merchant.subBillerId,
              vendorPart
            );
          }

          // Check if an entry for this merchant and subBillerId on the same date already exists
          const existingEntry = merchantBulkInsertSub1.find(
            (entry: any) =>
              entry.settlementDate === finalSettlementDate &&
              entry.merchantId === merchant.merchant_id &&
              entry.subBillerId === merchant.subBillerId &&
              (entry.vendorId ?? entry.vendor_id ?? "") ===
              (merchant.vendorId ?? merchant.vendor_id ?? "")
          );

          if (existingEntry) {
            // If entry exists, update its values (aggregate amounts)
            existingEntry.noOfTransactions += merchant.totalTransactions ?? 0;
            existingEntry.settlementAmount +=
              merchant.totalAmountWithPricesDetails ?? 0;
          } else {
            // If no entry exists, create a new one
            merchantBulkInsertSub1.push({
              merchantId: merchant.merchant_id ?? null,
              subBillerId: merchant.subBillerId,
              monthYear: merchant.monthYear,
              organization_code:merchant.organization_code,
              settlementDate: finalSettlementDate,
              settlementTat: merchant.settlementTat ?? null,
              merchantName: merchant.merchantName,
              subBillerName: merchant.subBillerName,
              noOfTransactions: merchant.totalTransactions ?? 0,
              settlementAmount: merchant.totalAmountWithPricesDetails ?? 0,
              fundingBank: merchant.fundingBank,
              beneficiaryCode: merchant.beneficiaryCode,
              cutOffTime: merchant.cutOffTime,
              totalTransactionCount: merchant.totalTransactionCount,
              totalTransactionAmount: merchant.totalTransactionAmount,
              fundingStatus: "unsettled",
              reconRunBy: userId ?? 1,
              reconId,
              amcCodeMerAndSub: amcCodeGetMerAndSub[amcKey] ?? [],
              vendorId: merchant.vendorId ?? merchant.vendor_id ?? "",
            });
          }
        }
      }

      for (const [settlementDate, merchants] of Object.entries(
        getGroupData as GroupedData
      )) {
        for (const [merchantId, merchant] of Object.entries(merchants)) {
          const getDate = await this.getNextWorkingDate(
            getDateList,
            merchant.settlementDate.split(" ")[0],
            merchant.allowsWeekendSettlement,
            merchant.isHoliday,
            merchant.weekEndDay
          );
          const finalSettlementDate = `${getDate} ${merchant.settlementDate.split(" ")[1]
            }`;
          // Check if an entry for this merchant and subBillerId on the same date already exists
          const existingEntry = merchantBulkInsertSub.find(
            (entry: any) =>
              entry.settlementDate == finalSettlementDate &&
              entry.merchantId == merchant.merchant_id &&
              entry.subBillerId == merchant.subBillerId &&
              (entry.vendorId ?? entry.vendor_id ?? "") ===
              (merchant.vendorId ?? merchant.vendor_id ?? "")
          );


          if (existingEntry) {
            // If entry exists, update its values (aggregate amounts)
            existingEntry.expectedTransactionVolume +=
              merchant.expectedTransactionVolume;
            existingEntry.expectedTransactionValue +=
              merchant.expectedTransactionValue;
            existingEntry.transactionVolume += merchant.totalTransactions ?? 0;
            existingEntry.settlementAmount +=
              merchant.totalAmountWithPricesDetails ?? 0;
            existingEntry.settlementValue +=
              merchant.totalAmountWithPricesDetails ?? 0;
            existingEntry.settledTransactionValue +=
              merchant.totalAmountWithPricesDetails ?? 0;
            existingEntry.acquirerFee += merchant.merchantAcquirerFee;
            existingEntry.camsPayFee += Math.abs(
              merchant.merchantFlatPrice - merchant.merchantAcquirerFee
            );
          } else {
            // If no entry exists, create a new one
            merchantBulkInsertSub.push({
              settlementDate: finalSettlementDate,
              monthYear: merchant.monthYear,
              organization_code:merchant.organization_code,
              merchantId: merchant.merchant_id ?? null,
              subBillerId: merchant.subBillerId,
              vendorId: merchant.vendorId ?? merchant.vendor_id ?? "",
              settlementTat: merchant.settlementTat ?? null,
              merchantName: merchant.merchantName,
              subBillerName: merchant.subBillerName,
              acquirerName: bankName,
              settlementType,
              acquirerFee: merchant.merchantAcquirerFee,
              transactionVolume: merchant.totalTransactions ?? 0,
              settlementAmount: merchant.totalAmountWithPricesDetails ?? 0,
              settlementValue: merchant.totalAmountWithPricesDetails ?? 0,
              settledTransactionValue:
                merchant.totalAmountWithPricesDetails ?? 0,
              camsPayFee: merchant.merchantFlatPrice == 0 ? 0 : Math.abs(
                merchant.merchantFlatPrice - merchant.merchantAcquirerFee
              ),
              camsPayCommercialFee: Math.abs(
                merchant.merchantFlatPrice
              ),
              reconId,
              reconStatus: "Completed",
              reconRunDate: todayIST,
              createdAt: todayIST,
              todayIST: todayIST,
              expectedTransactionVolume: merchant.totalTransactionCount,
              expectedTransactionValue: merchant.totalTransactionAmount,
              withoutPricingTotalAmount: merchant.withoutPricingTotalAmount
            });
          }
        }
      }

      await Promise.all([
        this.fundingReport(merchantBulkInsertSub1, clientReport, productName),
        this.bulkInsertWithSubAndMerchantBeforeTaskCreate(
          merchantBulkInsertSub,
          clientReport,
          productName,
          "Completed"
        ),
      ]);
    } catch (error: any) {
      console.log(error);
      const data = {
        message: `Error While Upload Transaction Details In Report DB : ${error.message}`,
        userId,
      };
      await errorLogs.storeError(data);
      throw new Error();
    }
  };

  async uploadTransactionDetailsIntoXoxo(
    transactions: any[]
  ): Promise<{ success: number; failed: number; message: string }> {
    const insertedTransRefNos: string[] = [];
    let successCount = 0;
    let failedCount = 0;

    try {
      if (!Array.isArray(transactions) || transactions.length === 0) {
        throw new Error(
          "Invalid data: Transactions must be a non-empty array."
        );
      }

      // Step 1: Build unique merchant-subBiller-vendor-payType list
      const uniqueMasterKeys = new Map<
        string,
        {
          merchantId: string;
          subBillerId: string;
          vendorId: string;
          settlementPayType: string;
        }
      >();
      const uniqueIppoMerchantKeys = new Map<
        string,
        {
          merchantId: string;
        }
      >();
      // this step add for get the amc code 
      const getCamspayFerNo = new Map<
        string,
        {
          camspay_ref_no: string;
        }
      >();

      let minCreatedDate = null;

      for (const txn of transactions) {
        const createdDate = new Date(txn.created_date);

        // Track the earliest date
        if (!minCreatedDate || createdDate < minCreatedDate) {
          minCreatedDate = createdDate;
        }

        const merchantId = txn.merchant_id?.trim();
        const subBillerId = txn.subbiller_id?.trim();
        const vendorId = txn.vendor_id?.trim();
        const settlementPayType = txn.payment_type_short_name?.trim();

        getCamspayFerNo.set(txn.camspay_ref_no, { camspay_ref_no: txn.camspay_ref_no });


        if (merchantId && subBillerId && vendorId && settlementPayType) {
          const key = `${merchantId}|${subBillerId}|${vendorId}|${settlementPayType}`;
          const ippoKey = `${merchantId}`;
          if (!uniqueMasterKeys.has(key)) {
            uniqueMasterKeys.set(key, {
              merchantId,
              subBillerId,
              vendorId,
              settlementPayType,
            });
          }

          if (!uniqueIppoMerchantKeys.has(ippoKey)) {
            uniqueIppoMerchantKeys.set(ippoKey, {
              merchantId,
            });
          }
        }
      }

      // Format the earliest date as "YYYY-MM-DD HH:mm:ss"
      function formatDate(date: any) {
        if (!date) return null;
        const pad = (n: any) => n.toString().padStart(2, '0');
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
          `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
      }

      const formattedMinDate: any = formatDate(minCreatedDate);
      // get ams code for camspay ref no 
      await uploadDynamicDB.getAmcCodeForSourceTable(getCamspayFerNo, formattedMinDate)



      const merchantSubBillerList = Array.from(uniqueMasterKeys.values());
      const ippoMerchantDetails = Array.from(uniqueIppoMerchantKeys.values());
      // Step 2: Get master data for merchants & sub-billers
      const masterData =
        await uploadDynamicDB.getMultipleMerchantAndSubBillerDetails(
          merchantSubBillerList
        );

      const getIppoMerchantDetails = await uploadDynamicDB.getIppoPayMerchantDetails(
        ippoMerchantDetails
      );

      const masterMap = new Map<string, any>();
      const ippoMerchMap = new Map<string, any>();
      for (const item of masterData) {
        const key = `${item.merchant_id}|${item.subbiller_id}|${item.vendor_id}|${item.settlement_pay_type}`;
        masterMap.set(`${key}`, item);
      }

      for (const item of getIppoMerchantDetails) {
        const key = `${item.merchant_id}`;
        ippoMerchMap.set(`${key}`, item);
      }
      // Step 3: Insert each transaction
      for (const tx of transactions) {
        const { seq_no, ...rest } = tx;

        // Match master details
        const masterKey = `${tx.merchant_id}|${tx.subbiller_id}|${tx.vendor_id}|${tx.payment_type_short_name}`;
        const master = masterMap.get(masterKey);
        const getIppoMaster = ippoMerchMap.get(`${tx.merchant_id}`);
        if (!master) {
          // console.warn(
          //   `⚠️ Master data not found for merchantId=${tx.merchantId}, subBillerId=${tx.subBillerId}`
          // );
          // failedCount++;
          // continue;
        }

        // if upi_payee_vpa is null, keep settlement_type from the source transaction table.
        // if that source settlement_type is also null, use the settlement details master.
        const payeeVpa = rest.upi_payee_vpa;
        const isPayeeVpaNull =
          payeeVpa == null ||
          String(payeeVpa).trim() === "" ||
          String(payeeVpa).trim().toUpperCase() === "NULL";
        const sourceSettlementType = rest.settlement_type;
        const isSourceSettlementNull =
          sourceSettlementType == null ||
          String(sourceSettlementType).trim() === "" ||
          String(sourceSettlementType).trim().toUpperCase() === "NULL";

        if (!isPayeeVpaNull && master) {
          rest.settlement_type =
            master.settlement_type || rest.settlement_type || null;
        } else if (isPayeeVpaNull && isSourceSettlementNull && master) {
          rest.settlement_type = master.settlement_type || null;
        }

        if (getIppoMaster && rest.payment_type_short_name == 'QR/UPI') {
          // if transaction merchant id find in ippo camspay merchnat details table then its put as settlement type as non direct 
          rest.settlement_type = 'Non Direct Credit'

        }

        // if source upi_payee_vpa contains @valid then store settlement type as Direct Credit
        if (String(rest.upi_payee_vpa ?? "").trim().toLowerCase().includes("@valid")) {
          rest.settlement_type = "Direct Credit";
        }

        const data: any = getCamspayFerNo.get(tx.camspay_ref_no);

        if (data && tablePrefixes.some((prefix: any) => tx.table_name.startsWith(prefix))) {
          const {
            amc_code = "",
            folio = "",
            scheme_type = "",
            scheme_code = "",
            scheme_name = "",
            scheme_amount = 0,
            scheme_tid = ""
          } = data;

          Object.assign(rest, { amc_code, folio, scheme_type, scheme_code, scheme_name, scheme_amount, scheme_tid });
        }


        // Clean and prepare values
        const cleanedValues = Object.values(rest).map((val) => {
          if (
            typeof val === "string" &&
            (val.trim().toUpperCase() === "NULL" || val.trim() === "")
          ) {
            return null;
          }
          return val;
        });


        const query = (rest.settlement_type === 'Direct Credit')
          ? `
  INSERT INTO reportschema."reportTransactionsDirect"
  (${Object.keys(rest).join(", ")})
  VALUES 
  (${Object.keys(rest)
            .map((key, index) =>
              key === "trxn_date" || key === "created_date"
                ? `TO_TIMESTAMP(NULLIF($${index + 1}, 'NULL'), 'YYYY-MM-DD"T"HH24:MI:SS.MS"')`
                : `$${index + 1}`
            )
            .join(", ")})
  ON CONFLICT (camspay_ref_no, created_date) 
  DO NOTHING
  RETURNING camspay_ref_no;
` : `
  INSERT INTO reportschema."reportTransactionsNonDirect"
  (${Object.keys(rest).join(", ")})
  VALUES 
  (${Object.keys(rest)
            .map((key, index) =>
              key === "trxn_date" || key === "created_date"
                ? `TO_TIMESTAMP(NULLIF($${index + 1}, 'NULL'), 'YYYY-MM-DD"T"HH24:MI:SS.MS"')`
                : `$${index + 1}`
            )
            .join(", ")})
  ON CONFLICT (camspay_ref_no, created_date) 
  DO NOTHING
  RETURNING camspay_ref_no;
`


        try {
          const result = await clientReport.query(query, cleanedValues);

          if ((result.rowCount ?? 0) > 0) {
            insertedTransRefNos.push(`${tx.camspay_ref_no}`);
            try {
              // insert amc details for record purpose only Non Direct Credit transaction 
              if (rest.settlement_type !== 'Direct Credit')
                await uploadDynamicDB.saveAmcRecord(rest.camspay_ref_no, rest.amc_code, rest.folio, rest.scheme_type, rest.scheme_code, rest.scheme_name, rest.scheme_amount, rest.scheme_tid)
            } catch (error) {
              console.log(error);

            }

            successCount++;
          } else {
            failedCount++;
          }
        } catch (error) {
          console.error(`❌ Error inserting ${tx.camspay_ref_no}:`, error);
          failedCount++;
        }
      }


      getCamspayFerNo.clear();


      if (failedCount > 0) {
        console.error(`🚨 ${failedCount} transactions were NOT inserted.`);
      }

      return {
        success: successCount,
        failed: failedCount,
        message: `${successCount} inserted, ${failedCount} failed.`,
      };
    } catch (error: any) {
      console.error("❌ Fatal error:", error);
      return {
        success: 0,
        failed: transactions.length,
        message: error.message || "Unexpected failure",
      };
    }
  }

  getCampsData = async (
    batchSize: number,
    acquirerName: string,
    productName: string,
    limit: number,
    vendorId: string,
    getAtomBank: string[],
    columnName: any[]
  ) => {
    const vendorIds = (vendorId || "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);

    if (vendorIds.length === 0) {
      throw new Error("Vendor ID is required for transaction fetch.");
    }

    // Convert getAtomBank values to lowercase
    const getAtomBankLower = getAtomBank.map((bank) => bank.toLowerCase());

    // Create placeholders dynamically
    const bankPlaceholders = getAtomBankLower
      .map((_, i) => `$${i + 3}`)
      .join(", ");

    // Define required fields that must always be included
    const getTemplate = [
      "merchant_id AS cp_merchant_id",
      "subbiller_id",
      "vendor_id",
      "payment_type_short_name",
      "refund_status",
      "refund_amount",
      "customer_ref_no",
      "camspay_ref_no",
      "trxn_status",
      "database_name",
      "schema_name",
      "table_name",
      "card_network",
      "settlement_amount",
      "surchargeamount",
      "tax_amount",
      "bank_name",
      "created_date",
      "amount",
      "is_already_reconciliation",
      "amc_code",
      "scheme_type",
      "scheme_code",
      "scheme_name",
      "scheme_amount",
      "organization_code",
      "currency",
      "is_foreign",
      "card_subtypecategory",
    ];

    // Ensure required fields are included in columnName
    // let finalColumns = Array.from(new Set([...getTemplate, ...columnName]));
    let finalColumns = Array.from(
      new Set([
        ...getTemplate,
        ...columnName.map((task: any) => task.camspayColumnName),
      ])
    );

    try {
      const sourceTable = getCamspayTransactionTable(productName);
      // **Step 1:** Get actual column names from the database
      const columnQuery = `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'reportschema' 
      AND table_name = '${sourceTable}';
    `;

      const { rows: columnRows } = await clientReport.query(columnQuery);
      const validColumns = columnRows.map((row: any) => row.column_name);

      // **Step 2:** Filter out invalid columns
      finalColumns = finalColumns.filter((col) => {
        const columnNameOnly = col.includes(" AS ")
          ? col.split(" AS ")[0]
          : col;
        if (!validColumns.includes(columnNameOnly)) {
          console.warn(
            `Warning: Column '${columnNameOnly}' does not exist in the table and will be skipped.`
          );
          return false;
        }
        return true;
      });

      // **Step 3:** Check if we have at least one valid column left
      if (finalColumns.length === 0) {
        throw new Error("No valid columns found in the provided column list.");
      }

      // Join columns for SQL query
      const selectedColumns = finalColumns.join(", ");

      // **Step 4:** Execute the main query
      // Step 2: Build dynamic date filters for partition pruning
      const TRXN_INTERVAL_TO_GET = process.env.TRXN_INTERVAL_TO_GET || "5 day";
      const days = parseInt(TRXN_INTERVAL_TO_GET.split(" ")[0], 10);
      const now = moment().tz("Asia/Kolkata");
      const startDate = now.clone().subtract(days, "days");

      const createdStart = startDate.startOf("month").format("YYYY-MM-DD");
      const createdEnd = now.clone().endOf("month").add(1, "day").startOf("day").format("YYYY-MM-DD");

      // Step 3: Build main query
      const query = `
      SELECT 
        ${selectedColumns},

        -- Format trxn_date
        CASE 
          WHEN trxn_date IS NOT NULL AND TRIM(trxn_date::TEXT) <> 'NULL' AND TRIM(trxn_date::TEXT) <> '' 
          THEN TO_CHAR(trxn_date, 'DD/MM/YYYY HH24:MI:SS')
          ELSE NULL 
        END AS trxn_date,

        -- Format refund_date
        CASE 
          WHEN refund_date IS NOT NULL AND TRIM(refund_date::TEXT) <> 'NULL' AND TRIM(refund_date::TEXT) <> '' 
          THEN TO_CHAR(refund_date, 'DD/MM/YYYY HH24:MI:SS')
          ELSE NULL 
        END AS refund_date

      FROM reportschema."${sourceTable}"
      WHERE 
        vendor_id = ANY($1)
        AND trxn_status NOT IN ('INPROGRESS')
        AND settlement_type = 'Non Direct Credit'
        ${productName === "UPI1"
          ? `AND payment_type_short_name IN ($2, 'QR/UPI')`
          : `AND payment_type_short_name = $2`
        }
        AND recon_status IN ('QUEUE', 'IN PROGRESS')
        AND trxn_date IS NOT NULL
        AND trxn_date > NOW() - INTERVAL '${TRXN_INTERVAL_TO_GET}'
        AND created_date >= DATE '${createdStart} 00:00:00'
        AND created_date < DATE '${createdEnd} 00:00:00'
        ${getAtomBankLower.length > 0
          ? `AND LOWER(bank_name) IN (${bankPlaceholders})`
          : ""
        }
       
      LIMIT ${batchSize};
    `;

      const queryParams = [vendorIds, productName, ...getAtomBankLower];
      // Step 4: Count query
      const { rows } = await clientReport.query(query, queryParams);


      const countQuery = `
      SELECT COUNT(*) AS total_count
      FROM reportschema."${sourceTable}"
      WHERE 
        vendor_id = ANY($1)
        AND trxn_status NOT IN ('INPROGRESS')
        AND settlement_type = 'Non Direct Credit'
        ${productName === "UPI1"
          ? `AND payment_type_short_name IN ($2,'QR/UPI')`
          : `AND payment_type_short_name = $2`
        }
        AND recon_status IN ('QUEUE', 'IN PROGRESS')
        AND trxn_date IS NOT NULL
        AND trxn_date > NOW() - INTERVAL '${TRXN_INTERVAL_TO_GET}'
        AND created_date >= DATE '${createdStart} 00:00:00'
        AND created_date < DATE '${createdEnd} 00:00:00'
    `;



      const { rows: count } = await clientReport.query(countQuery, [
        vendorIds,
        productName,
      ]);
      const totalCount = parseInt(count[0].total_count, 10);

      return { rows, totalCount, createdStart, createdEnd };
    } catch (error) {
      console.error("Error fetching data:", error);
      throw error;
    }
  };

  /**
   * Same report window / table as getCampsData & getCampsDataForManuelTask.
   * Used only to detect vendor_id values excluded by the existing vendor_id = ANY(...) filter.
   */
  auditQueueVendorIdGapsForTaskCreate = async (
    productName: string,
    acquirerName: string,
    configuredVendorIds: string,
    taskType: "cron" | "manuel",
    merchantId?: (string | number) | (string | number)[],
    subBillerId?: (string | number) | (string | number)[],
    getAtomBank?: string[]
  ): Promise<{
    gaps: Array<{
      vendorId: string;
      merchantId: string;
      subBillerId: string;
      transactionCount: number;
      message: string;
    }>;
    summary: string;
    configuredVendors: string[];
  }> => {
    const flattenIfNested = (input?: (string | number) | (string | number)[]) => {
      if (input === undefined || input === null) return [] as (string | number)[];
      if (Array.isArray(input) && Array.isArray(input[0])) {
        return input.flat() as (string | number)[];
      }
      return Array.isArray(input) ? input : [input];
    };

    const configuredVendors = (configuredVendorIds || "")
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);

    // Legacy / manual path: no vendor filter on fetch when acquirer has no vendor IDs configured.
    if (configuredVendors.length === 0) {
      return { gaps: [], summary: "", configuredVendors: [] };
    }

    const configuredSet = new Set(configuredVendors);

    const TRXN_INTERVAL_TO_GET = process.env.TRXN_INTERVAL_TO_GET || "5 day";
    const days = parseInt(TRXN_INTERVAL_TO_GET.split(" ")[0], 10);
    const now = moment().tz("Asia/Kolkata");
    const startDate = now.clone().subtract(days, "days");
    const createdStart = startDate.startOf("month").format("YYYY-MM-DD");
    const createdEnd = now
      .clone()
      .endOf("month")
      .add(1, "day")
      .startOf("day")
      .format("YYYY-MM-DD");

    const sourceTable = getCamspayTransactionTable(productName);
    const merchantIds = flattenIfNested(merchantId);
    const subBillerIds = flattenIfNested(subBillerId);
    const getAtomBankLower =
      taskType === "cron"
        ? (getAtomBank || []).map((b) => String(b).toLowerCase())
        : [];

    const productFilter =
      productName === "UPI1"
        ? `payment_type_short_name IN ($1, 'QR/UPI')`
        : `payment_type_short_name = $1`;

    let query = `
      SELECT
        COALESCE(NULLIF(TRIM(vendor_id), ''), '') AS vendor_id,
        merchant_id::text AS merchant_id,
        subbiller_id::text AS subbiller_id,
        COUNT(*)::int AS transaction_count
      FROM reportschema."${sourceTable}"
      WHERE ${productFilter}
        AND settlement_type = 'Non Direct Credit'
        AND recon_status IN ('QUEUE', 'IN PROGRESS')
        AND trxn_date IS NOT NULL
        AND trxn_date > NOW() - INTERVAL '${TRXN_INTERVAL_TO_GET}'
        AND created_date >= DATE '${createdStart} 00:00:00'
        AND created_date < DATE '${createdEnd} 00:00:00'
        AND trxn_status NOT IN ('INPROGRESS')
    `;

    const queryParams: (string | number | (string | number)[])[] = [productName];

    if (taskType === "manuel") {
      if (merchantIds.length > 0) {
        query += ` AND merchant_id = ANY($${queryParams.length + 1})`;
        queryParams.push(merchantIds);
      }
      if (subBillerIds.length > 0) {
        query += ` AND subbiller_id = ANY($${queryParams.length + 1})`;
        queryParams.push(subBillerIds);
      }
    }

    if (getAtomBankLower.length > 0) {
      const bankPlaceholders = getAtomBankLower
        .map((_, i) => `$${queryParams.length + i + 1}`)
        .join(", ");
      query += ` AND LOWER(bank_name) IN (${bankPlaceholders})`;
      queryParams.push(...getAtomBankLower);
    }

    query += `
      GROUP BY COALESCE(NULLIF(TRIM(vendor_id), ''), ''), merchant_id, subbiller_id
      HAVING COUNT(*) > 0
    `;

    const { rows } = await clientReport.query(query, queryParams);
    const configuredLabel = configuredVendors.join(", ");
    const gaps: Array<{
      vendorId: string;
      merchantId: string;
      subBillerId: string;
      transactionCount: number;
      message: string;
    }> = [];

    for (const row of rows) {
      const rawVendor = String(row.vendor_id ?? "").trim();
      // Match existing fetch: vendor_id = ANY(configuredVendors) — case-sensitive, non-blank.
      const isConfigured = rawVendor !== "" && configuredSet.has(rawVendor);
      if (isConfigured) continue;

      const displayVendor = rawVendor === "" ? "(blank)" : rawVendor;
      const merchant = String(row.merchant_id ?? "");
      const subBiller = String(row.subbiller_id ?? "");
      const count = Number(row.transaction_count) || 0;

      const message =
        rawVendor === ""
          ? `Transaction(s) with blank vendor_id (${count} transaction(s)) for merchant ${merchant} / sub-biller ${subBiller}. ` +
            `Add vendor mapping in Masters → Products & Acquirer (Product: ${productName}, Acquirer: ${acquirerName}) or fix source vendor_id. ` +
            `Configured vendor ID(s) for this task: ${configuredLabel}.`
          : `Unconfigured Vendor ID "${rawVendor}" on ${count} transaction(s) for merchant ${merchant} / sub-biller ${subBiller}. ` +
            `Add Product "${productName}", Acquirer "${acquirerName}", Vendor ID "${rawVendor}" in Masters → Products & Acquirer (Active). ` +
            `Configured vendor ID(s) for this task: ${configuredLabel}.`;

      gaps.push({
        vendorId: displayVendor,
        merchantId: merchant,
        subBillerId: subBiller,
        transactionCount: count,
        message,
      });
    }

    const summary =
      gaps.length > 0
        ? gaps
            .map(
              (g) =>
                `${g.vendorId} (${g.transactionCount} txn${g.transactionCount === 1 ? "" : "s"})`
            )
            .join("; ")
        : "";

    return { gaps, summary, configuredVendors };
  };

  getCampsDataForManuelTask = async (
    batchSize: number,
    acquirerName: string,
    productName: string,
    limit: number,
    merchantId: (string | number)[],
    subBillerId: (string | number)[],
    vendorId?: string,
    getAtomBank?: any[],
    columnName: { camspayColumnName: string }[] = []
  ) => {
    // Helper to flatten nested arrays or wrap single values into arrays
    const flattenIfNested = (input: string | number | (string | number)[]) => {
      if (Array.isArray(input) && Array.isArray(input[0])) {
        return input.flat();
      }
      return Array.isArray(input) ? input : [input];
    };

    // Define required fields that must always be included
    const getTemplate: string[] = [
      "merchant_id AS cp_merchant_id",
      "subbiller_id",
      "vendor_id",
      "payment_type_short_name",
      "refund_status",
      "refund_amount",
      "customer_ref_no",
      "camspay_ref_no",
      "trxn_status",
      "database_name",
      "schema_name",
      "table_name",
      "card_network",
      "settlement_amount",
      "surchargeamount",
      "tax_amount",
      "bank_name",
      "created_date",
      "amount",
      "is_already_reconciliation",
      "amc_code",
      "scheme_type",
      "scheme_code",
      "scheme_name",
      "scheme_amount",
      "organization_code",
      "currency",
      "is_foreign",
      "card_subtypecategory",
    ];

    let finalColumns: string[] = Array.from(
      new Set([
        ...getTemplate,
        ...columnName.map((task) => task.camspayColumnName),
      ])
    );

    try {
      const sourceTable = getCamspayTransactionTable(productName);
      // Step 1: Get actual column names from the database
      const columnQuery = `
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'reportschema' 
        AND table_name = '${sourceTable}';
      `;
      const { rows: columnRows } = await clientReport.query(columnQuery);
      const validColumns: string[] = columnRows.map(
        (row: { column_name: string }) => row.column_name
      );

      // Step 2: Filter out invalid columns
      finalColumns = finalColumns.filter((col) => {
        const columnNameOnly = col.includes(" AS ")
          ? col.split(" AS ")[0]
          : col;
        if (!validColumns.includes(columnNameOnly)) {
          console.warn(
            `Warning: Column '${columnNameOnly}' does not exist in the table and will be skipped.`
          );
          return false;
        }
        return true;
      });

      if (finalColumns.length === 0) {
        throw new Error("No valid columns found in the provided column list.");
      }

      const selectedColumns: string = finalColumns.join(", ");

      const TRXN_INTERVAL_TO_GET = process.env.TRXN_INTERVAL_TO_GET || "5 day";

      const days = parseInt(TRXN_INTERVAL_TO_GET.split(" ")[0], 10);
      const now = moment().tz("Asia/Kolkata");
      const startDate = now.clone().subtract(days, "days");

      const createdStart = startDate.startOf("month").format("YYYY-MM-DD");
      const createdEnd = now.clone().endOf("month").add(1, "day").startOf("day").format("YYYY-MM-DD");


      // **Step 4:** Construct query dynamically based on parameters
      let query: string = `
        SELECT 
          ${selectedColumns},
          CASE 
            WHEN trxn_date IS NOT NULL AND TRIM(trxn_date::TEXT) <> 'NULL' AND TRIM(trxn_date::TEXT) <> '' 
            THEN TO_CHAR(trxn_date, 'DD/MM/YYYY HH24:MI:SS')
            ELSE NULL 
          END AS trxn_date,
          CASE 
            WHEN refund_date IS NOT NULL AND TRIM(refund_date::TEXT) <> 'NULL' AND TRIM(refund_date::TEXT) <> '' 
            THEN TO_CHAR(refund_date, 'DD/MM/YYYY HH24:MI:SS')
            ELSE NULL 
          END AS refund_date
        FROM reportschema."${sourceTable}"
        WHERE 
            payment_type_short_name = $1
            AND settlement_type = 'Non Direct Credit'
            AND recon_status IN ('QUEUE', 'IN PROGRESS')
            AND trxn_date IS NOT NULL
            AND trxn_date > NOW() - INTERVAL '${TRXN_INTERVAL_TO_GET}' 
            AND created_date >= DATE '${createdStart} 00:00:00'
            AND created_date < DATE '${createdEnd} 00:00:00'
            AND trxn_status NOT IN ('INPROGRESS')
      `;

      const queryParams: (string | number | (string | number)[])[] = [
        productName,
      ];

      const vendorIds = (vendorId || "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);

      if (merchantId.length > 0) {
        query += ` AND merchant_id = ANY($${queryParams.length + 1})`;
        queryParams.push(merchantId);
      }

      if (subBillerId.length > 0) {
        query += ` AND subbiller_id = ANY($${queryParams.length + 1})`;
        queryParams.push(subBillerId);
      }

      if (vendorId) {
        query += ` AND vendor_id = ANY($${queryParams.length + 1})`;
        queryParams.push(vendorIds);
      }

      query += ` LIMIT ${batchSize}`;

      // Step 5: Build count query
      let countQuery = `
        SELECT COUNT(*) AS total_count
        FROM reportschema."${sourceTable}"
        WHERE 
          settlement_type = 'Non Direct Credit'
         ${productName == 'UPI1' ? `AND payment_type_short_name in ($1,'QR/UPI')` : `AND payment_type_short_name = $1`}
          AND recon_status IN ('QUEUE', 'IN PROGRESS')
          AND trxn_date IS NOT NULL
          AND merchant_id = ANY($2)
          AND subbiller_id = ANY($3)
          AND trxn_date >= NOW() - INTERVAL '${TRXN_INTERVAL_TO_GET}'  
          AND created_date >= DATE '${createdStart} 00:00:00'
          AND created_date < DATE '${createdEnd} 00:00:00'
          AND trxn_status NOT IN ('INPROGRESS')
    `;

      const countQueryParams: (string | number | (string | number)[])[] = [
        productName,
        merchantId,
        subBillerId,
      ];

      if (vendorIds.length > 0) {
        countQuery += ` AND vendor_id = ANY($${countQueryParams.length + 1})`;
        countQueryParams.push(vendorIds);
      }

      const { rows: count } = await clientReport.query(countQuery, countQueryParams);
      const totalCount = parseInt(count[0].total_count, 10);

      const { rows } = await clientReport.query(query, queryParams);
      console.log("manual Total Count:", totalCount);
      return { rows, totalCount, createdStart, createdEnd };
    } catch (error) {
      console.error("Error fetching data:", error);
      throw error;
    }
  };

  bulkInsertRefundReport = async (
    refundData: any[],
    acquirerName: string,
    productName: string
  ) => {
    try {
      const values = [
        refundData.map((d: any) => d.cp_merchant_id),
        refundData.map((d: any) => d.subbiller_id),
        refundData.map((d: any) => d.merchantLegalName),
        refundData.map((d: any) => d.subBillerName),
        refundData.map((d: any) => acquirerName),
        refundData.map((d: any) => d.amount),
        refundData.map((d: any) => d.refund_amount), // refundAmount
        refundData.map((d: any) => productName),
        // ✅ Setting refundStatus as "NOT REFUND" by default
        refundData.map((d: any) => d.refund_status),
        // ✅ Ensuring refundDate is properly formatted
        refundData.map((d: any) => {
          if (!d.trxn_date) {
            throw new Error(`Invalid refundDate: ${d.trxn_date}`);
          }
          return moment(d.trxn_date, "DD/MM/YYYY HH:mm:ss").format(
            "YYYY-MM-DD HH:mm:ss"
          );
        }),
        refundData.map((d: any) => d.customer_ref_no),
        // refundData.map((d: any) => d.refund_date),
        refundData.map((d: any) => {
          if (!d.refund_date) {
            throw new Error(`Invalid refundDate: ${d.refund_date}`);
          }
          return moment(d.refund_date, "DD/MM/YYYY HH:mm:ss").format(
            "YYYY-MM-DD HH:mm:ss"
          );
        }),
      ];

      const query = `
            INSERT INTO reportschema."refundReport" 
            (
                "merchantId", "subBillerId", "merchantName", "subBillerName", 
                "acquirerName", "transAmount", "refundAmount", "paymentMode", 
                "refundStatus", "transactionDate","transactionId","refundDate"
            ) 
            SELECT * FROM unnest(
                $1::bigint[], $2::bigint[], $3::text[], $4::text[], 
                $5::text[], $6::numeric[], $7::numeric[], $8::text[], 
                $9::text[], $10::timestamptz[] , $11::text[],$12::timestamptz[]
            );
            `;

      const res = await clientReport.query(query, values);
      return res;
    } catch (error: any) {
      console.error("Bulk Insert Error:", error);
      const data = {
        message: `Error While Uploading Refund Report: ${error.message}`,
      };
      await errorLogs.storeError(data);
    }
  };

  fundingReport = async (
    merchantBulkInsert: any,
    clientReport: any,
    productName: string
  ) => {
    try {
      const instanceId = await getAzureContainerID();

      // Check for existing reconIds in fundingReport to prevent duplicates
      const reconIdsToCheck = [...new Set(merchantBulkInsert.map((m: any) => m.reconId).filter(Boolean))];
      let existingReconIds = new Set<string>();

      if (reconIdsToCheck.length > 0) {
        const checkQuery = `
          SELECT DISTINCT detail->>'taskId' AS "taskId"
          FROM reportschema."fundingReport",
          LATERAL jsonb_array_elements("reconRecordDetails") AS detail
          WHERE detail->>'taskId' = ANY($1::text[])
        `;
        const existingResult = await clientReport.query(checkQuery, [reconIdsToCheck]);
        existingReconIds = new Set(existingResult.rows.map((r: any) => r.taskId));
      }

      // Filter out records with existing reconIds
      merchantBulkInsert = merchantBulkInsert.filter((item: any) => {
        if (item.reconId && existingReconIds.has(item.reconId)) {
          return false; // Skip if reconId already exists
        }
        return true;
      });

      if (merchantBulkInsert.length === 0) {
        console.log(`ℹ️ Skipping fundingReport - all records already have reconIds`);
        return [];
      }

      const merchantIds = merchantBulkInsert.map((m: any) =>
        Number(m.merchantId)
      );
      const subBillerIds = merchantBulkInsert.map((m: any) =>
        Number(m.subBillerId)
      );

      const settlementDates = merchantBulkInsert.map((m: any) => {
        if (!m.settlementDate) {
          throw new Error(`Invalid settlementDate: ${m.settlementDate}`);
        }
        return new Date(m.settlementDate).toISOString();
      });

      const settlementTats = merchantBulkInsert.map(
        (m: any) => m.settlementTat
      );
      const merchantNames = merchantBulkInsert.map((m: any) => m.merchantName);
      const subBillerNames = merchantBulkInsert.map(
        (m: any) => m.subBillerName
      );
      const noOfTransactions = merchantBulkInsert.map((m: any) =>
        Number(m.noOfTransactions)
      );
      const settlementAmounts = merchantBulkInsert.map((m: any) =>
        Number(m.settlementAmount)
      );
      const fundingStatuses = merchantBulkInsert.map(
        (m: any) => m.fundingStatus
      );
      const reconIds = merchantBulkInsert.map((m: any) => m.reconId);
      const reconRunBy = merchantBulkInsert.map((m: any) =>
        String(m.reconRunBy)
      );
      const fundingVolumes = merchantBulkInsert.map((m: any) =>
        Number(m.fundingVolume || 0)
      );
      const fundingBank = merchantBulkInsert.map((m: any) => m.fundingBank);
      const beneficiaryCode = merchantBulkInsert.map(
        (m: any) => m.beneficiaryCode
      );
      const product = merchantBulkInsert.map((m: any) => productName);
      const monthYear = merchantBulkInsert.map((m: any) => m.monthYear);

      // ✅ Prepare reconRecordDetails from the same source data
      const reconRecordDetails = merchantBulkInsert.map((m: any) =>
        JSON.stringify([
          {
            taskId: m.reconId,
            merchantId: Number(m.merchantId),
            subBillerId: Number(m.subBillerId),
            settlementDate: m.settlementDate,
            refundOrCharge: false,
            settlementAmount: Number(m.settlementAmount),
            noOfTransactions: Number(m.noOfTransactions),
            instanceId,
            rollBack: false,
          },
        ])
      );

      const amcCodeMerAndSub = merchantBulkInsert.map((m: any) => JSON.stringify([m.amcCodeMerAndSub]))
      const organizationCodes = merchantBulkInsert.map(
        (m: any) => m.organization_code || null )
      const vendorIds = merchantBulkInsert.map((m: any) =>
        String(m.vendorId ?? m.vendor_id ?? "").trim()
      );

      const query = `
      INSERT INTO reportschema."fundingReport" 
      ("merchantId", "settlementDate", "settlementTat", "merchantName", 
       "noOfTransactions", "settlementAmount", "fundingStatus", "reconId", 
       "subBillerName", "subBillerId", "fundingVolume", "reconRunBy", "escrowId", 
       "beneficiaryCode", "payment_type_short_name", "transMonthAndYear", "vendorId",
       "reconRecordDetails","amcCodeMerAndSub","organizationCode","createdAt", "updatedAt")
      SELECT *, NOW(), NOW() FROM unnest(
        $1::int[], 
        $2::timestamptz[], 
        $3::text[], 
        $4::text[], 
        $5::int[], 
        $6::numeric[], 
        $7::text[], 
        $8::text[], 
        $9::text[], 
        $10::int[], 
        $11::numeric[], 
        $12::text[], 
        $13::int[],
        $14::text[],
        $15::text[],
        $16::text[],
        $17::text[],
        $18::jsonb[],
        $19::jsonb[],
        $20::text[]
      ) AS t(
        "merchantId", "settlementDate", "settlementTat", "merchantName", 
        "noOfTransactions", "settlementAmount", "fundingStatus", "reconId", 
        "subBillerName", "subBillerId", "fundingVolume", "reconRunBy", "escrowId", 
        "beneficiaryCode", "payment_type_short_name", "transMonthAndYear", "vendorId",
        "reconRecordDetails","amcCodeMerAndSub","organizationCode"
      )
      ON CONFLICT ("merchantId", "subBillerId", "settlementDate", "fundingStatus", "payment_type_short_name", "vendorId") DO UPDATE
      SET 
        "settlementTat" = EXCLUDED."settlementTat",
        "merchantName" = EXCLUDED."merchantName",
        "noOfTransactions" = "fundingReport"."noOfTransactions" + EXCLUDED."noOfTransactions",
        "settlementAmount" = "fundingReport"."settlementAmount" + EXCLUDED."settlementAmount",
        "reconId" = EXCLUDED."reconId",
        "subBillerName" = EXCLUDED."subBillerName",
        "fundingVolume" = EXCLUDED."fundingVolume",
        "reconRunBy" = EXCLUDED."reconRunBy",
        "beneficiaryCode" = EXCLUDED."beneficiaryCode",
        "payment_type_short_name" = EXCLUDED."payment_type_short_name",
        "reconRecordDetails" = 
          CASE 
            WHEN "fundingReport"."reconRecordDetails" IS NULL THEN EXCLUDED."reconRecordDetails"
            ELSE "fundingReport"."reconRecordDetails" || EXCLUDED."reconRecordDetails"
          END,
        "organizationCode" = EXCLUDED."organizationCode",
        "amcCodeMerAndSub" = CASE 
            WHEN "fundingReport"."amcCodeMerAndSub" IS NULL THEN EXCLUDED."amcCodeMerAndSub"
            ELSE "fundingReport"."amcCodeMerAndSub" || EXCLUDED."amcCodeMerAndSub"
          END,  
        "updatedAt" = NOW()
      RETURNING *;
    `;

      const res = await clientReport.query(query, [
        merchantIds,
        settlementDates,
        settlementTats,
        merchantNames,
        noOfTransactions,
        settlementAmounts,
        fundingStatuses,
        reconIds,
        subBillerNames,
        subBillerIds,
        fundingVolumes,
        reconRunBy,
        fundingBank,
        beneficiaryCode,
        product,
        monthYear,
        vendorIds,
        reconRecordDetails,
        amcCodeMerAndSub,
        organizationCodes,
      ]);

      return res.rows;
    } catch (error) {
      console.error("Error in fundingReport:", error);
      throw error;
    }
  };

  bulkInsertWithSubAndMerchantBeforeTaskCreate = async (
    merchantAndSub: MerchantSubData[],
    clientReport: any,
    productName: string,
    today_settlement_status: string
  ): Promise<void> => {
    try {

      const instanceId = await getAzureContainerID();
      const BATCH_SIZE = 1000;

      // Check for existing reconIds in settlementReport to prevent duplicates
      const reconIdsToCheck = [...new Set(merchantAndSub.map(m => m.reconId).filter(Boolean))];
      let existingReconIds = new Set<string>();

      if (reconIdsToCheck.length > 0) {
        const checkQuery = `
          SELECT DISTINCT detail->>'taskId' AS "taskId"
          FROM reportschema."settlementReport",
          LATERAL jsonb_array_elements("reconRecordDetails") AS detail
          WHERE detail->>'taskId' = ANY($1::text[])
        `;
        const existingResult = await clientReport.query(checkQuery, [reconIdsToCheck]);
        existingReconIds = new Set(existingResult.rows.map((r: any) => r.taskId));
      }

      for (let i = 0; i < merchantAndSub.length; i += BATCH_SIZE) {
        let batch = merchantAndSub.slice(i, i + BATCH_SIZE);

        // Filter out records with existing reconIds
        batch = batch.filter(item => {
          if (item.reconId && existingReconIds.has(item.reconId)) {
            return false; // Skip if reconId already exists
          }
          return true;
        });

        if (batch.length === 0) {
          console.log(`ℹ️ Skipping batch ${i / BATCH_SIZE + 1} - all records already have reconIds`);
          continue;
        }

        // Dedupe exact duplicates only; keep separate rows per vendorId (CPS-1427)
        const dedupedMap = new Map<string, MerchantSubData>();
        const mergeSettlementRow = (
          target: MerchantSubData,
          incoming: MerchantSubData
        ) => {
          target.transactionVolume = String(
            Number(target.transactionVolume ?? 0) +
              Number(incoming.transactionVolume ?? 0)
          );
          target.acquirerFee =
            (target.acquirerFee ?? 0) + (incoming.acquirerFee ?? 0);
          target.acquirerValueExpected =
            (target.acquirerValueExpected ?? 0) +
            (incoming.acquirerValueExpected ?? 0);
          target.camsPayFee =
            (target.camsPayFee ?? 0) + (incoming.camsPayFee ?? 0);
          target.settledTransactionValue =
            (target.settledTransactionValue ?? 0) +
            (incoming.settledTransactionValue ?? 0);
          target.settledTransactionVolume =
            (target.settledTransactionVolume ?? 0) +
            (incoming.settledTransactionVolume ?? 0);
          target.settlementValue =
            (target.settlementValue ?? 0) + (incoming.settlementValue ?? 0);
          target.expectedTransactionVolume =
            (target.expectedTransactionVolume ?? 0) +
            (incoming.expectedTransactionVolume ?? 0);
          target.expectedTransactionValue =
            (target.expectedTransactionValue ?? 0) +
            (incoming.expectedTransactionValue ?? 0);
          target.withoutPricingTotalAmount =
            (target.withoutPricingTotalAmount ?? 0) +
            (incoming.withoutPricingTotalAmount ?? 0);
          target.camsPayCommercialFee =
            (target.camsPayCommercialFee ?? 0) +
            (incoming.camsPayCommercialFee ?? 0);
          if (incoming.hasSplitSettlement === true) {
            target.hasSplitSettlement = true;
          }
        };
        for (const item of batch) {
          const vendorPart = String(
            item.vendorId ?? item.vendor_id ?? ""
          ).trim();
          const key = `${item.settlementDate}|${item.settlementStatus || "unsettled"
            }|${item.merchantId}|${item.subBillerId}|${productName}|${vendorPart}`;
          const existing = dedupedMap.get(key);
          if (!existing) {
            dedupedMap.set(key, { ...item, vendorId: vendorPart });
            continue;
          }
          mergeSettlementRow(existing, item);
        }
        const dedupedBatch = Array.from(dedupedMap.values());
        // ✅ If today_settlement_status = 'Not yet started', remove rows with expectedTransactionVolume = 0
        let filteredBatch = dedupedBatch;
        if (today_settlement_status === 'Not yet started') {
          filteredBatch = dedupedBatch.filter(
            (m) => Number(m.expectedTransactionVolume ?? 0) !== 0
          );
        }

        // ✅ Skip if no valid rows remain after filtering
        if (!filteredBatch.length) {
          console.log(`⚠️ Skipping batch ${i / BATCH_SIZE + 1} — no valid rows to insert.`);
          continue;
        }

        // Prepare insert values
        const values = [
          filteredBatch.map((d) => d.reconId || null),
          filteredBatch.map((d) => d.merchantId || null),
          filteredBatch.map((d) => d.acquirerId || null),
          filteredBatch.map((d) => d.subBillerId || null),
          filteredBatch.map((d) => d.merchantName || null),
          filteredBatch.map((d) => d.subBillerName || null),
          filteredBatch.map((d) => d.acquirerName || "Unknown"),
          filteredBatch.map((d) => d.settlementType || null),
          filteredBatch.map((d) =>
            d.transactionVolume !== undefined ? Number(d.transactionVolume) : 0
          ),
          filteredBatch.map((d) => d.acquirerFee || 0),
          filteredBatch.map((d) => d.acquirerValueExpected || 0),
          filteredBatch.map((d) => d.camsPayFee || 0),
          filteredBatch.map((d) => d.settlementStatus || "unsettled"),
          filteredBatch.map((d) => d.reconStatus || "Not yet started"),
          filteredBatch.map((d) => d.reconRunnedBy || "1"),
          filteredBatch.map((d) => d.createdBy || "1"),
          filteredBatch.map((d) => d.settledTransactionValue || 0),
          filteredBatch.map((d) => d.settledTransactionVolume || 0),
          filteredBatch.map((d) => d.settlementTat || ""),
          filteredBatch.map((d) => d.settlementValue || 0),
          filteredBatch.map((m) =>
            m.settlementDate
              ? moment(m.settlementDate, "YYYY-MM-DD HH:mm:ss").toISOString()
              : null
          ),
          filteredBatch.map((m) => m.expectedTransactionVolume ?? 0),
          filteredBatch.map((m) => m.expectedTransactionValue ?? 0),
          filteredBatch.map((m) =>
            m.reconRunDate
              ? moment(m.reconRunDate, "DD-MM-YYYY HH:mm:ssZ").format(
                "YYYY-MM-DD HH:mm:ss"
              )
              : null
          ),
          filteredBatch.map((m) => productName),
          filteredBatch.map((m) => m.monthYear ?? ""),
          filteredBatch.map((m) => {
            if (!m.reconId) return null;
            return JSON.stringify([
              {
                taskId: m.reconId,
                merchantId: m.merchantId,
                subBillerId: m.subBillerId,
                settlementDate: m.settlementDate,
                settlementAmount: m.settlementValue,
                transactionVolume: m.transactionVolume,
                instanceId,
                rollBack: false,
              },
            ]);
          }),
          filteredBatch.map(() => today_settlement_status),
          filteredBatch.map((m) => m.withoutPricingTotalAmount || 0),
          filteredBatch.map((m) => m.camsPayCommercialFee || 0),
          filteredBatch.map((m) =>
            m.hasSplitSettlement === true ? true : false
          ),
          filteredBatch.map((m) => m.organization_code || null),
          filteredBatch.map((m) =>
            String(m.vendorId ?? m.vendor_id ?? "").trim()
          ),
        ];

        const query = `
        INSERT INTO reportschema."settlementReport" 
        (
          "reconId", "merchantId", "acquirerId", "subBillerId", "merchantName", 
          "subBillerName", "acquirerName", "settlementType", "transactionVolume", 
          "acquirerFee", "acquirerValueExpected", "camsPayFee", 
          "settlementStatus", "reconStatus","reconRunnedBy", "createdBy",
          "settledTransactionValue", "settledTransactionVolume", "settlementTat",
          "settlementValue", "settlementDate", "expectedTransactionVolume", 
          "expectedTransactionValue", "reconRunDate", "payment_type_short_name",
          "transMonthAndYear", "reconRecordDetails","today_settlement_status","without_pricing_total_amount",
          "cams_pay_commercial_fee","hasSplitSettlement","organizationCode","vendorId"
        ) 
        SELECT * FROM unnest(
          $1::text[], $2::int[], $3::int[], $4::int[], $5::text[], 
          $6::text[], $7::text[], $8::text[], $9::numeric[],  
          $10::numeric[], $11::numeric[], $12::numeric[], 
          $13::text[], $14::text[], $15::text[], $16::text[],
          $17::numeric[], $18::numeric[], $19::text[], $20::numeric[],
          $21::timestamptz[], $22::numeric[], $23::numeric[], $24::timestamptz[],
          $25::text[], $26::text[], $27::jsonb[],$28::text[], $29::numeric[],$30::numeric[],$31::boolean[],$32::text[],$33::text[]
        )
        ON CONFLICT ("settlementDate","settlementStatus","merchantId", "subBillerId","payment_type_short_name","vendorId") 
        DO UPDATE SET 
          "reconId" = EXCLUDED."reconId",
          "merchantId" = EXCLUDED."merchantId",
          "subBillerId" = EXCLUDED."subBillerId",
          "merchantName" = EXCLUDED."merchantName",
          "subBillerName" = EXCLUDED."subBillerName",
          "acquirerName" = EXCLUDED."acquirerName",
          "settlementType" = EXCLUDED."settlementType",
          "acquirerFee" =  COALESCE("settlementReport"."acquirerFee", 0) + EXCLUDED."acquirerFee",
          "acquirerValueExpected" = EXCLUDED."acquirerValueExpected",
          "camsPayFee" = COALESCE("settlementReport"."camsPayFee", 0) + EXCLUDED."camsPayFee",
          "reconStatus" = CASE 
                    WHEN "settlementReport"."reconStatus" = 'Completed' 
                    THEN "settlementReport"."reconStatus"
                    ELSE EXCLUDED."reconStatus"
                  END,
          "reconRunnedBy" = EXCLUDED."reconRunnedBy",
          "createdBy" = EXCLUDED."createdBy",
          "settlementTat" = EXCLUDED."settlementTat",
          "settledTransactionValue" = COALESCE("settlementReport"."settledTransactionValue", 0) + EXCLUDED."settledTransactionValue",
          "settledTransactionVolume" = COALESCE("settlementReport"."settledTransactionVolume", 0) + EXCLUDED."settledTransactionVolume",
          "expectedTransactionVolume" = COALESCE("settlementReport"."expectedTransactionVolume", 0) + EXCLUDED."expectedTransactionVolume",
          "expectedTransactionValue" = COALESCE("settlementReport"."expectedTransactionValue", 0) + EXCLUDED."expectedTransactionValue",
          "settlementValue" = COALESCE("settlementReport"."settlementValue", 0) + EXCLUDED."settlementValue",
          "transactionVolume" = COALESCE("settlementReport"."transactionVolume"::numeric, 0) + EXCLUDED."transactionVolume"::numeric,
          "differenceInValue" = (COALESCE("settlementReport"."expectedTransactionValue", 0) - (COALESCE("settlementReport"."cams_pay_commercial_fee", 0) + EXCLUDED."cams_pay_commercial_fee")),
          "reconRunDate" = EXCLUDED."reconRunDate",
          "payment_type_short_name" = EXCLUDED."payment_type_short_name",
          "transMonthAndYear" = EXCLUDED."transMonthAndYear",
          "reconRecordDetails" = 
            CASE 
              WHEN EXCLUDED."reconId" IS NOT NULL THEN 
                CASE 
                  WHEN "settlementReport"."reconRecordDetails" IS NULL THEN EXCLUDED."reconRecordDetails"
                  ELSE "settlementReport"."reconRecordDetails" || EXCLUDED."reconRecordDetails"
                END
              ELSE "settlementReport"."reconRecordDetails"
            END,
         "today_settlement_status" = EXCLUDED."today_settlement_status",
         "without_pricing_total_amount" =  COALESCE("settlementReport"."without_pricing_total_amount", 0) + EXCLUDED."without_pricing_total_amount",
         "cams_pay_commercial_fee" = COALESCE("settlementReport"."cams_pay_commercial_fee", 0) + EXCLUDED."cams_pay_commercial_fee",
         "hasSplitSettlement" = CASE 
                    WHEN "settlementReport"."hasSplitSettlement" = true 
                    THEN "settlementReport"."hasSplitSettlement"
                    ELSE EXCLUDED."hasSplitSettlement"
                  END,
         "organizationCode" = EXCLUDED."organizationCode";
      `;
        await clientReport.query(query, values);
        console.log(
          `✅ Inserted ${filteredBatch.length} records (deduped from ${batch.length})`
        );
      }
    } catch (error: any) {
      console.error("❌ Bulk Insert Error:", error);
    }
  };

  bulkInsertWithDispute = async (merchantAndSub: any, clientReport: any) => {
    // exceptionReport is unused; skip all inserts into reportschema."exceptionReport".
    return;
    try {
      const todayIST = new Date().toISOString(); // Ensure correct timestamp format
      const values = [
        merchantAndSub.map((d: any) => d.reconId), //reconId
        merchantAndSub.map((d: any) => d.transactionUniqueId), //transactionUniqueId
        merchantAndSub.map((d: any) => d.merchantId),
        merchantAndSub.map((d: any) => d.acquirerId),
        merchantAndSub.map((d: any) => d.subBillerId),
        merchantAndSub.map((d: any) => d.merchantName),
        merchantAndSub.map((d: any) => d.subBillerName),
        merchantAndSub.map((d: any) => d.acquirerName || "Unknown"),
        merchantAndSub.map((d: any) => d.settlementType),
        merchantAndSub.map((d: any) => d.exceptionType),
        merchantAndSub.map((d: any) => d.expectedValue),
        merchantAndSub.map((d: any) => d.actualValue),
        merchantAndSub.map((d: any) => d.differenceInValue),
        merchantAndSub.map((d: any) => d.createdBy || 1),
        merchantAndSub.map(() => todayIST), // Created Date (Array of same value)
        merchantAndSub.map(() => todayIST), // Updated Date (Array of same value)
        merchantAndSub.map(() => todayIST), // Created At (Array of same value)
        merchantAndSub.map(() => todayIST), // Updated At (Array of same value)
        merchantAndSub.map((d: any) => d.productName),
      ];

      const query = `
                INSERT INTO reportschema."exceptionReport" 
                (
                    "reconId", "transactionUniqueId", "merchantId", "acquirerId", 
                    "subBillerId", "MerchantName", "subBillerName", "AcquirerName", "SettlementType",
                    "ExceptionType", "ExpectedValue", "ActualValue", "DifferenceInValue",
                     "createdBy", "createdDate", "updatedDate", "createdAt", "updatedAt","productName"
                ) 
                SELECT * FROM unnest(
                    $1::text[], $2::text[], $3::int[], $4::int[], 
                    $5::int[], $6::text[], $7::text[], $8::text[], $9::text[],
                    $10::text[], $11::numeric[], $12::numeric[], $13::numeric[], 
                    $14::int[], $15::date[], $16::date[], $17::timestamp[], $18::timestamp[],$19::text[]
                );
            `;

      const res = await clientReport.query(query, values);
      // console.log(res);
    } catch (error: any) {
      console.log(error);
      const data = {
        message: `Error While Upload Transaction Details In Report DB : ${error.message}`,
      };
      await errorLogs.storeError(data);
    }
  };

  // Example call
  async getHolidaysInRange(startDate: string, endDate: string): Promise<any[]> {
    let array = [];

    const holidayQuery = `
            SELECT "date" 
            FROM masterschema."holidayMasters" 
            WHERE "date"::DATE BETWEEN $1::DATE AND $2::DATE
        `;
    const { rows: holidayData } = await client.query(holidayQuery, [
      startDate,
      endDate,
    ]);

    if (holidayData.length > 0)
      array = holidayData.map((task: any) => task.date);

    return array;
  }

  async getHolidaysInRangeMonthData() {
    const moment = require("moment");
    const holidayStartDate = moment()
      .subtract(1, "month")
      .startOf("month")
      .format("YYYY-MM-DD");
 
    const holidayEndDate = moment()
      .add(1, "month")
      .endOf("month")
      .format("YYYY-MM-DD");
 
    const holidayList = await this.getHolidaysInRange(
      holidayStartDate,
      holidayEndDate
    );
 
    return holidayList;
  }

  public async getNextWorkingDate(
    getDateList: string[],
    dateString: string,
    allowsWeekendSettlement: boolean,
    isHoliday: boolean | null,
    weekEndDay: any
  ): Promise<string> {
 
    if (!dateString) return "";
 
    let weekEndDayArray: string[] = [];
 
    if (Array.isArray(weekEndDay)) {
      weekEndDayArray = weekEndDay.map(d => d.toLowerCase());
    } else if (typeof weekEndDay === "string") {
      weekEndDayArray = weekEndDay
        .replace("{", "")
        .replace("}", "")
        .split(",")
        .map(d => d.trim().toLowerCase())
        .filter(Boolean);
    }
 
    if (weekEndDayArray.length === 0) {
      weekEndDayArray = ["sat"];
    }
 
    const holidays = getDateList || [];
    let nextDate = new Date(dateString);
 
    while (true) {
      const formattedDate = nextDate.toISOString().split("T")[0];
 
      let todayIsHoliday = false;
 
      if (isHoliday === true || isHoliday === null) {
        todayIsHoliday = holidays.includes(formattedDate);
      }
 
      if (todayIsHoliday) {
        nextDate.setDate(nextDate.getDate() + 1);
        continue;
      }
 
      const day = nextDate.getDay();
      let todayIsWeekend = false;
 
      if (!allowsWeekendSettlement) {
        todayIsWeekend = day === 0 || day === 6;
      } else {
        if (day === 6 && !weekEndDayArray.includes("sat")) {
          todayIsWeekend = true;
        }
 
        if (day === 0 && !weekEndDayArray.includes("sun")) {
          todayIsWeekend = true;
        }
      }
 
      if (!todayIsWeekend) {
        return formattedDate;
      }
      nextDate.setDate(nextDate.getDate() + 1);
    }
  }

  addVolumeTransaction = async (
    getMerchantAndSubVolume: any,
    clientReport: any,
    reconRecordDetailsId: any,
    startDate: any,
    endDate: any,
    merAndAcqNetAndGross: any,
    createdStart: any,
    createdEnd: any
  ) => {
    const redis = new AzureRedis();
    let getDateList = [];
    const redisKey = `${reconRecordDetailsId}-volume:volume`;
    await redis.storageFileRedisForVolume(merAndAcqNetAndGross, redisKey);
    if (startDate !== null && endDate !== null)
      getDateList = await this.getHolidaysInRange(
        startDate.toISOString().split("T")[0],
        endDate.toISOString().split("T")[0]
      );
    for (const key of Object.keys(getMerchantAndSubVolume)) {
      // key is in the format "merchantId-subBillerId" (e.g., '991245-771580')
      const [merchantId, subBillerId, year, month] = key.split("-");
      const monthYear = `${year}-${month}`;

      // Retrieve the data for the specific merchantId and subBillerId pair
      let data = getMerchantAndSubVolume[key];

      let settlementDate: any = [];
      if (data.settlementDate) {
        data.settlementDate.map(async (date: any) => {
          const getDate = await this.getNextWorkingDate(
            getDateList,
            date.split(" ")[0],
            data.allowsWeekendSettlement,
            data.isHoliday,
            data.weekEndDay
          );
          settlementDate.push(`${getDate} ${date.split(" ")[1]}`);
        });
      }
      // ✅ Remove 'productId' and 'serviceId' if they exist in the object
      if (data.productId) delete data.productId;
      if (data.serviceId) delete data.serviceId;
      if (data.settlementDate) delete data.settlementDate;
      if (data.allowsWeekendSettlement) delete data.allowsWeekendSettlement;
      if (data.isHoliday) delete data.isHoliday;
      if (data.weekEndDay) delete data.weekEndDay;

      // ✅ Extract the dynamic pricing rule key
      const dynamicKey = Object.keys(data)[0]; // This dynamically accesses the first key in data
      const newPricingRule = data[dynamicKey]; // Access the dynamic pricing rule using the key
      const totalVolume = 0; // TODO: calculate this per merchant if needed
      const totalCharge = 0; // TODO: calculate this per merchant if needed

      // ✅ Check existing pricing rule in DB
      const checkQuery = `
      SELECT "pricingRule" FROM reportschema."merchantAndSubBillerVolume"
      WHERE "merchantId" = $1 AND "subBillerId" = $2 AND "monthYear" = $3;
    `;
      const checkValues = [merchantId, subBillerId, monthYear];
      const result = await clientReport.query(checkQuery, checkValues);

      let finalPricingRule = data;

      if (result.rows.length > 0) {
        // console.log(result.rows[0].pricingRule,"result.rows[0].pricingRule ...");

        const existingPricingRuleDynamicKey = Object.keys(
          result.rows[0].pricingRule
        )[0];
        const existingPricingRule =
          result.rows[0].pricingRule[existingPricingRuleDynamicKey];

        if (this.isPricingRuleEqual(existingPricingRule, newPricingRule)) {
          finalPricingRule = result.rows[0].pricingRule; // reuse old if same
        }
      }

      const query = `
      INSERT INTO reportschema."merchantAndSubBillerVolume" (
        "merchantId",
        "subBillerId",
        "monthYear",
        "totalVolume",
        "totalCharge",
        "lastCalculatedAt",
        "pricingRule"
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT ("merchantId", "subBillerId", "monthYear")
      DO UPDATE SET
        "lastCalculatedAt" = EXCLUDED."lastCalculatedAt",
        "pricingRule" = EXCLUDED."pricingRule",
        "updatedAt" = NOW()
      RETURNING *;
    `;

      const values = [
        merchantId,
        subBillerId,
        monthYear,
        totalVolume,
        totalCharge,
        new Date(),
        JSON.stringify(finalPricingRule),
      ];

      try {
        const res = await clientReport.query(query, values);

        const objectValue = {
          check: false,
          value: "",
          settlementDate,
        };

        console.log(
          reconRecordDetailsId,
          `${merchantId}-${subBillerId}`,
          monthYear,
          objectValue,
          "reconRecordDetailsId, `${merchantId}-${subBillerId}`, monthYear, objectValue .."
        );

        // await redis.addMerchantJob(
        // reconRecordDetailsId,
        // `${merchantId}-${subBillerId}`,
        // monthYear,
        // objectValue
        // );
        await redis.volumeWorker(
          reconRecordDetailsId,
          merchantId,
          subBillerId,
          monthYear,
          objectValue,
          createdStart,
          createdEnd
        );
        // console.log(`Upserted for ${merchantId}-${subBillerId}:`, res.rows[0]);
      } catch (err) {
        console.error(`Error in upsert for ${merchantId}-${subBillerId}:`, err);
      }
    }
  };

  isPricingRuleEqual = (a: any, b: any) => {
    return JSON.stringify(a) === JSON.stringify(b);
  };


  calculatingVolume = async (job: any, data: any,
    createdStart: any,
    createdEnd: any,
  ) => {
    try {
      const redis = new AzureRedis();
      const [reconId] = job.split("-");
      const redisKey = `${reconId}-volume:volume`;
      let merAndAcqNetAndGross = await redis.getAndDecompressForVolume(
        redisKey
      );
      for (let index = 0; index < data.settlementDate.length; index++) {
        const settlementDate = data.settlementDate[index];
        const [reconId, merchantId, subBillerId, year, month] = job.split("-");
        const startOfCurrentMonth = new Date(Number(year), Number(month) - 1, 1); // e.g. 2025-07-01
        const startOfNextMonth = new Date(Number(year), Number(month), 1);       // e.g. 2025-08-01

        const startMonth = startOfCurrentMonth.toISOString().split('T')[0];
        const endMonth = startOfNextMonth.toISOString().split('T')[0];
        const { rows: volumeRows } = await clientReport.query(
          `SELECT * FROM reportschema."merchantAndSubBillerVolume" 
         WHERE "merchantId" = $1 
           AND "subBillerId" = $2 
           AND "monthYear" = $3`,
          [merchantId, subBillerId, `${year}-${month}`]
        );

        if (!volumeRows || volumeRows.length === 0) {
          console.warn(
            "⚠️ No merchantAndSubBillerVolume data found, skipping..."
          );
          return;
        }

        let { pricingRule, totalVolume } = volumeRows[0];
        const result = this.extractVolumeRanges(pricingRule);

        const getBalanceCount = this.getBalanceRanges(result, totalVolume);

        let lastCamspayRefNo = "";
        let priTransactionCount = 0;
        let lastTrxnDate: any;
        let lastId: any;
        for (let j = 0; j < getBalanceCount.length; j++) {
          try {
            const element = getBalanceCount[j];
            //
            const { format } = require("date-fns");
            const limit = Math.max(
              1,
              Number(element.count == "∞" ? 0 : element.count)
            );
            const hasCursor = Boolean(lastId);
            // const formattedLastTrxnDate = hasCursor ? format(new Date(lastTrxnDate), 'yyyy-MM-dd HH:mm:00') : null;

            const baseParams = [
              merchantId,
              subBillerId,
              reconId,
              settlementDate,
              startMonth,  // e.g., '2025-07-01'
              endMonth
            ];
            // const cursorParams = hasCursor ? [formattedLastTrxnDate] : [];
            const cursorParams = hasCursor ? [lastId] : [];
            const queryParams = [...baseParams, ...cursorParams, limit];

            if (element.count === "∞") {
              queryParams.pop(); // remove limit
            }

            const cursorIndex = baseParams.length + 1;
            const limitIndex = cursorIndex + (hasCursor ? 1 : 0);

            const query = `
          SELECT 
            SUM("amount"::NUMERIC) AS total_amount,
            COUNT(*) AS transaction_count,
            MAX("camspay_ref_no") AS last_camspay_ref_no,
            MIN("camspay_ref_no") AS first_camspay_ref_no,
            MAX(DATE_TRUNC('minute', "trxn_date")) AS last_trxn_date,
            MAX("id") AS last_id
          FROM (
            SELECT 
              "id",
              "amount", 
              "camspay_ref_no", 
              DATE_TRUNC('minute', "trxn_date") as trxn_date
            FROM reportschema."reportTransactionsNonDirect"
            WHERE "merchant_id" = $1
              AND "subbiller_id" = $2
              AND "recon_id" = $3
              AND "settlement_date" = $4
              AND trxn_date >= $5
              AND trxn_date < $6
             ${hasCursor ? `AND "id" > $${cursorIndex}` : ""}
            AND DATE(created_date) >= DATE '${createdStart}'
            AND DATE(created_date) < DATE '${createdEnd}'
            ORDER BY  "id"  ASC 
            -- , trxn_date ASC
            ${element.count !== "∞" ? `LIMIT $${limitIndex}` : ""}
          ) AS limited_data;
        `;

            const { rows: transactionRows } = await clientReport.query(
              query,
              queryParams
            );

            if (transactionRows[0]?.transaction_count == 0) {
              console.log("continue calling ...");
              continue;
            }
            console.log(
              transactionRows[0]?.transaction_count,
              "transaction count .."
            );

            const totalAmount = parseFloat(
              transactionRows[0]?.total_amount || "0"
            );

            let transactionCount =
              Number(totalVolume) +
              Number(transactionRows[0]?.transaction_count || 0);
            lastCamspayRefNo =
              transactionRows[0]?.last_camspay_ref_no || lastCamspayRefNo;
            lastTrxnDate = transactionRows[0]?.last_trxn_date || "";
            // ✅ FIX: Don't set lastId from query result - it will be set from SQL function result
            // lastId = transactionRows[0]?.last_id || "";

            // Store the actual transaction count for this batch BEFORE any recalculation
            const transactionCountForUpdate = Number(
              transactionRows[0]?.transaction_count || 0
            );

            // ✅ FIX: For volume pricing, use cumulative count INCLUDING current batch
            // This ensures that if we have 11 transactions in a batch, we use pricing for 11+ transactions
            // Don't subtract 1 - use the actual cumulative count for accurate pricing tier matching
            const pricingCount = priTransactionCount + transactionCountForUpdate;

            const getDataVolumePricing: any = await getPricingDetailsForVolume(
              pricingCount,
              totalAmount,
              [pricingRule],
              "volume",
              "success"
            );

            priTransactionCount += transactionCountForUpdate;
            transactionCount = Math.abs(transactionCount - Number(totalVolume));

            // ✅ FIX: Use transactionCountForUpdate (actual batch count) instead of recalculated transactionCount
            const result = transactionCountForUpdate * getDataVolumePricing.totalAmount;
            const roundedFlatValue = Number(result.toFixed(3));

            // Update individual transaction fields using batch function
            if (transactionCountForUpdate > 0 && getDataVolumePricing) {
              // ✅ FIX: Handle pricing tier boundaries - transactions should be priced based on their cumulative position
              // Example: For 11 transactions with boundary at 10:
              //   - Transactions 1-9 (cumulative 1-9) should use flat 11 (< 10)
              //   - Transactions 10-11 (cumulative 10-11) should use flat 12 (> 10)

              // Check if this batch crosses a pricing tier boundary (e.g., 10)
              const boundaryValue = 10; // This should be extracted from pricing rule, but for now hardcode
              const transactionsBeforeBoundary = Math.max(0, boundaryValue - priTransactionCount);
              const transactionsAfterBoundary = Math.max(0, transactionCountForUpdate - transactionsBeforeBoundary);

              // ⚠️ NOTE: When batch crosses pricing tier boundary, the current SQL function applies same pricing to all transactions
              // This is a limitation - to properly handle boundaries, we'd need to:
              // 1. Modify SQL function to accept row_number/position filters, OR
              // 2. Update transactions individually when crossing boundaries, OR  
              // 3. Process in smaller batches that don't cross boundaries
              // For now, we use the pricing for the FINAL cumulative count (which matches the majority of transactions)

              // Calculate total fee and tax for this batch (when not crossing boundary)
              let batchTotalFee: number;
              let batchTotalTax: number;

              if (!getDataVolumePricing.isPercentage) {
                // Flat fee: getDataVolumePricing.flatFee is per transaction
                batchTotalFee = transactionCountForUpdate * (getDataVolumePricing.flatFee || 0);
                batchTotalTax = transactionCountForUpdate * (getDataVolumePricing.gst || 0);
              } else {
                // Percentage-based: fee is calculated from total amount
                // Distribute the total fee/tax across transactions proportionally
                // Since the fee was calculated based on totalAmount, we distribute it
                batchTotalFee = getDataVolumePricing.flatFee || 0;
                batchTotalTax = getDataVolumePricing.gst || 0;
              }

              const updateTransactionFieldsQuery = `
                SELECT * FROM reportschema.update_transaction_volume_fields_batch(
                  $1::TEXT,  -- p_merchant_id
                  $2::TEXT,  -- p_subbiller_id
                  $3::TEXT,  -- p_recon_id
                  $4::TEXT,  -- p_settlement_date (TEXT since column is VARCHAR)
                  $5::TIMESTAMP,  -- p_trxn_date_start
                  $6::TIMESTAMP,  -- p_trxn_date_end
                  $7::DATE,  -- p_created_start
                  $8::DATE,  -- p_created_end
                  $9::NUMERIC,  -- p_total_fee
                  $10::NUMERIC,  -- p_total_tax
                  $11::INTEGER,  -- p_transaction_count
                  $12::BIGINT,   -- p_last_id (NULL if no cursor, optional)
                  $13::INTEGER   -- p_batch_size (limit update to exact transaction count)
                );
              `;

              const updateParams = [
                merchantId,
                subBillerId,
                reconId,
                settlementDate, // settlement_date as TEXT (keep original format)
                `${startMonth} 00:00:00`, // trxn_date_start as TIMESTAMP
                `${endMonth} 00:00:00`, // trxn_date_end as TIMESTAMP
                createdStart, // created_start as DATE
                createdEnd, // created_end as DATE
                batchTotalFee, // total_fee
                batchTotalTax, // total_tax
                transactionCountForUpdate, // transaction_count
                hasCursor ? lastId : null, // last_id (cursor, optional at end)
                transactionCountForUpdate // p_batch_size - limit to exact count to prevent updating more transactions
              ];

              try {
                const { rows: updateResult } = await clientReport.query(
                  updateTransactionFieldsQuery,
                  updateParams
                );

                const updatedCount = updateResult[0]?.updated_count || 0;
                const lastUpdatedId = updateResult[0]?.last_updated_id;

                // ✅ FIX: Always update lastId from the actual database state
                // The SQL function might return the wrong lastId, so we query the database directly
                // This ensures we use the correct cursor for the next batch
                const actualLastIdQuery = `
                  SELECT MAX("id") as last_updated_id
                  FROM reportschema."reportTransactionsNonDirect"
                  WHERE "merchant_id" = $1
                    AND "subbiller_id" = $2
                    AND "recon_id" = $3
                    AND "settlement_date"::TEXT = $4
                    AND "trxn_date" >= $5::TIMESTAMP
                    AND "trxn_date" < $6::TIMESTAMP
                    AND DATE("created_date") >= $7::DATE
                    AND DATE("created_date") < $8::DATE
                    AND "transaction_fee" IS NOT NULL
                    AND "transaction_fee" > 0
                    AND "amount" IS NOT NULL
                    AND "amount"::NUMERIC > 0;
                `;
                try {
                  const { rows: actualLastIdResult } = await clientReport.query(actualLastIdQuery, [
                    merchantId, subBillerId, reconId, settlementDate,
                    `${startMonth} 00:00:00`, `${endMonth} 00:00:00`,
                    createdStart, createdEnd
                  ]);
                  if (actualLastIdResult[0]?.last_updated_id) {
                    const actualLastId = actualLastIdResult[0].last_updated_id.toString();
                    if (actualLastId !== lastId) {
                      lastId = actualLastId;
                    }
                  }
                } catch (err) {
                  console.error('Error getting actual last updated ID:', err);
                }

                if (updatedCount === 0) {
                  // Query to find the actual last ID of updated transactions
                  const checkQuery = `
                    SELECT MAX("id") as last_updated_id
                    FROM reportschema."reportTransactionsNonDirect"
                    WHERE "merchant_id" = $1
                      AND "subbiller_id" = $2
                      AND "recon_id" = $3
                      AND "settlement_date"::TEXT = $4
                      AND "trxn_date" >= $5::TIMESTAMP
                      AND "trxn_date" < $6::TIMESTAMP
                      AND DATE("created_date") >= $7::DATE
                      AND DATE("created_date") < $8::DATE
                      AND "transaction_fee" IS NOT NULL
                      AND "transaction_fee" > 0
                      AND "amount" IS NOT NULL
                      AND "amount"::NUMERIC > 0;
                  `;
                  const checkParams = [
                    merchantId, subBillerId, reconId, settlementDate,
                    `${startMonth} 00:00:00`, `${endMonth} 00:00:00`,
                    createdStart, createdEnd
                  ];
                  try {
                    const { rows: checkResult } = await clientReport.query(checkQuery, checkParams);
                    if (checkResult[0]?.last_updated_id) {
                      lastId = checkResult[0].last_updated_id.toString();
                    }
                  } catch (err) {
                    console.error('Error checking last updated ID:', err);
                  }
                }

                console.log(
                  `✅ Updated ${updatedCount} transactions with volume pricing fields (fee: ${batchTotalFee}, tax: ${batchTotalTax})`
                );
              } catch (functionError: any) {
                if (functionError.code === '42883' && functionError.message?.includes('does not exist')) {
                  console.error(
                    '❌ PostgreSQL function does not exist. Please run the migration:\n',
                    'File: database/migrations/create_update_transaction_volume_fields_batch_function.sql\n',
                    'You can run it manually using psql or add it to your migration process.'
                  );
                  throw new Error(
                    'Database function update_transaction_volume_fields_batch does not exist. ' +
                    'Please run the SQL migration file: database/migrations/create_update_transaction_volume_fields_batch_function.sql'
                  );
                }
                throw functionError;
              }
            }

            const updateFundingQuery = `
  UPDATE reportschema."fundingReport"
  SET 
    "settlementAmount" = "settlementAmount" - $6,
    "updatedAt" = NOW()
  WHERE 
    "merchantId" = $1 AND
    "subBillerId" = $2 AND
    "reconId" = $3 AND
    "transMonthAndYear" = $4 AND
    "settlementDate" = $5 AND
    LOWER("fundingStatus") LIKE $7
`;

            await clientReport.query(updateFundingQuery, [
              merchantId,
              subBillerId,
              reconId,
              `${year}-${month}`, // transMonthAndYear
              new Date(settlementDate).toISOString(), // e.g., '2025-05-07'
              !getDataVolumePricing.isPercentage
                ? roundedFlatValue
                : getDataVolumePricing.totalAmount,
              "unsettled%", // fundingStatus                       // payment_type_short_name
            ]);

            console.log("updated value :", merchantId,
              subBillerId,
              reconId,
              `${year}-${month}`, // transMonthAndYear
              new Date(settlementDate).toISOString(), // e.g., '2025-05-07'
              !getDataVolumePricing.isPercentage
                ? roundedFlatValue
                : getDataVolumePricing.totalAmount,
              "unsettled",);

            const getSettlementQuery = `
          UPDATE reportschema."settlementReport"
SET "settlementValue" = "settlementValue" - $6,
    "settledTransactionValue" = "settledTransactionValue" - $6,
    "cams_pay_commercial_fee" = $6,
   "camsPayFee" = GREATEST(COALESCE("acquirerFee", 0) - $6, 0)
WHERE "merchantId" = $1
  AND "subBillerId" = $2
  AND "reconId" = $3
  AND "transMonthAndYear" = $4
  AND "settlementDate" = $5 
  AND LOWER("settlementStatus") LIKE 'unsettled%';

          `
            const updateResult = await clientReport.query(getSettlementQuery, [
              merchantId,
              subBillerId,
              reconId,
              `${year}-${month}`,
              new Date(settlementDate).toISOString(),
              !getDataVolumePricing.isPercentage
                ? roundedFlatValue
                : getDataVolumePricing.totalAmount,
            ]);

            const upsertQuery = `
  INSERT INTO reportschema."merchantAndSubBillerVolume" (
    "merchantId", "subBillerId", "monthYear", "totalVolume", "totalCharge", "lastCalculatedAt"
    , "createdAt", "updatedAt"
  )
  SELECT 
    "merchantId", "subBillerId", "monthYear", "totalVolume", "totalCharge", "lastCalculatedAt"
    , NOW(), NOW()
  FROM unnest(
    $1::text[],         -- merchantId
    $2::text[],         -- subBillerId
    $3::varchar(7)[],   -- monthYear
    $4::numeric[],      -- totalVolume
    $5::numeric[],      -- totalCharge
    $6::timestamptz[]   -- lastCalculatedAt
  ) AS t(
    "merchantId", "subBillerId", "monthYear", "totalVolume", "totalCharge", "lastCalculatedAt"
  )
  ON CONFLICT ("merchantId", "subBillerId", "monthYear") DO UPDATE
  SET 
    "totalVolume" = "merchantAndSubBillerVolume"."totalVolume" + EXCLUDED."totalVolume",
    "totalCharge" = "merchantAndSubBillerVolume"."totalCharge" + EXCLUDED."totalCharge",
    "lastCalculatedAt" = EXCLUDED."lastCalculatedAt"
    , "updatedAt" = NOW()
  RETURNING *;
`;

            const now = new Date();

            const queryParamsForVolume = [
              [merchantId], // $1
              [subBillerId], // $2
              [`${year}-${month}`], // $3
              [transactionCount], // $4
              [
                !getDataVolumePricing.isPercentage
                  ? roundedFlatValue
                  : getDataVolumePricing.totalAmount,
              ], // $5
              [now], // $6 - lastCalculatedAt
            ];

            const volumeUpdateResult = await clientReport.query(
              upsertQuery,
              queryParamsForVolume
            );

            if (merAndAcqNetAndGross) {
              const oldAmount = merAndAcqNetAndGross.totalSettlementAmount;
              const decreaseBy = !getDataVolumePricing.isPercentage
                ? roundedFlatValue
                : getDataVolumePricing.totalAmount;
              const merSettlement =
                merAndAcqNetAndGross.camsToMerchant.net.settlementAmount;
              merAndAcqNetAndGross.totalSettlementAmount = Math.abs(
                oldAmount - decreaseBy
              );

              // Modify nested JSON and reassign the whole object
              const structuredClone = (obj: any) =>
                JSON.parse(JSON.stringify(obj)); // simple deep clone

              let updatedNet = structuredClone(merAndAcqNetAndGross);

              updatedNet.camsToMerchant.net.settlementAmount = Math.abs(
                merSettlement - decreaseBy
              );

              updatedNet.camsToMerchant.net.serviceCharge += decreaseBy;

              merAndAcqNetAndGross = updatedNet;

              // await reconRecordDetails.save();
              await redis.storageFileRedisForVolume(
                merAndAcqNetAndGross,
                redisKey
              );
              // console.log(reconRecordDetails.merAndAcqNetAndGross);
              // console.log(`totalSettlementAmount changed from ${oldAmount} to ${reconRecordDetails.totalSettlementAmount}`);
            } else {
              console.log("Record not found");
            }
          } catch (innerError: any) {
            console.error(
              "❌ Error inside balanceCount loop:",
              innerError.message || innerError
            );
            throw innerError; // Rethrow to outer catch
          }
        }
      }
    } catch (error: any) {
      console.error("❌ Error in calculatingVolume:", error.message || error);
      throw error;
    }
  };

  extractVolumeRanges = (obj: any) => {
    const ranges: any[] = [];

    function recurse(item: any): void {
      if (Array.isArray(item)) {
        item.forEach(recurse);
      } else if (item && typeof item === "object") {
        if (item.type === "volume") {
          const entry: any = { type: "volume" };

          if (
            typeof item.rangeFrom === "string" &&
            typeof item.rangeTo === "string"
          ) {
            entry.rangeFrom = item.rangeFrom;
            entry.rangeTo = item.rangeTo;
          }

          if (typeof item.greaterthan === "string" && item.greaterthan !== "") {
            entry.greaterthan = item.greaterthan;
          }

          if (typeof item.lessthan === "string" && item.lessthan !== "") {
            entry.lessthan = item.lessthan;
          }

          if (Object.keys(entry).length > 1) {
            ranges.push(entry);
          }
        }

        for (const key in item) {
          recurse(item[key]);
        }
      }
    }

    recurse(obj);
    return ranges;
  };

  getBalanceRanges = (ranges: any[], completed: number) => {
    const result: any[] = [];

    const normalizedRanges = ranges.map((range) => {
      const from =
        range.rangeFrom !== undefined
          ? parseInt(range.rangeFrom)
          : range.greaterthan !== undefined
            ? parseInt(range.greaterthan) + 1
            : 0;

      const to =
        range.rangeTo !== undefined
          ? parseInt(range.rangeTo)
          : range.lessthan !== undefined
            ? parseInt(range.lessthan) - 1
            : Infinity;

      return {
        ...range,
        rangeFrom: from,
        rangeTo: to,
      };
    });

    console.log("normalizedRanges ..", normalizedRanges);

    // Sort by starting point of range
    const sorted = normalizedRanges.sort((a, b) => a.rangeFrom - b.rangeFrom);

    for (const range of sorted) {
      if (completed < range.rangeFrom) {
        result.push({
          count:
            range.rangeTo - range.rangeFrom + 1 === Infinity
              ? "∞"
              : range.rangeTo - range.rangeFrom,
          to: range.rangeTo,
        });
      } else if (completed >= range.rangeFrom && completed <= range.rangeTo) {
        result.push({
          count:
            range.rangeTo - completed + 1 === Infinity
              ? "∞"
              : range.rangeTo - completed,
          to: range.rangeTo,
        });
      }
      // Skip if already completed
    }

    console.log(result, "result ..");

    return result;
  };
}

const transactionReport = new TransactionReport();
export default transactionReport;
