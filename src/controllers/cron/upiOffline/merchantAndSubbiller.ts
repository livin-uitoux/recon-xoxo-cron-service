import client from "../../../database/pgDatabaseForMaster";
import { getAcquirerCategorySid } from "../../../helpers/reconPricingCalculate";
import ErrorLog from "../../../database/models/errorLogs"; // Adjust import path as needed
class MerchantAndSubBiller {
  async getTheMerchantPricingDetails(
    acquirerName: any,
    merchantIds: any,
    subBillerIds: any,
    acquirerId: any,
    productId: any,
    getCampsData: any,
    productName: any,
    templatesId: any,
    categoryId: any,
    subCategoryId: any,
    getAtomBankMerSub:any,
    getAcqCatAndSubId:any
  ) {

    const verifyAtomBankAfterPricing :any = {}
    const query = `
SELECT
  mp.*,
  mp."isActive" AS "merchantPricingIsActive",
  mo."merchantCode",
  mo."merchantLegalName",
  mo."status" AS "merchantStatus",
  mo."isActive" AS "merchantActive",
  sb."subBillerCode",
  sb."subBillerName",
  p."productName",
  ms."settlementTatId",
  ms."fundingBank",
  ms."beneficiaryCode",
  ms."cutOffTime",
  ms."dmoStatus",
  st."settlementTat",
  ms."isHoliday",
  ms."weekEndSettlement",
  ms."weekEndDay",
  mp."acquirerSettlementModeId",
  mp."merchantSettlementModeId",
  sm1."settlementMode" AS "acquirerSettlementMode",
  sm2."settlementMode" AS "merchantSettlementMode",
  rcm."reconConfigStatus",
  rcm."reconConfigApprovalStatus",
  msc."subCategory",
  mc."category",
  mc."id" AS "merchantCategoryId",
  msc."category" AS "merchantSubCategoryId"
FROM masterschema."merchantProductPricings" mp
LEFT JOIN masterschema."merchantOnboardings" mo ON mo."id" = mp."merchantId"
LEFT JOIN masterschema."subBillers" sb ON sb."id" = mp."subBillerId"
LEFT JOIN masterschema."reconConfigMappings" rcm ON rcm."merchantId" = mo."id" AND rcm."subBillerId" = sb."id" AND rcm."templateId" = $5
LEFT JOIN masterschema."products" p ON p."id" = mp."productId"
LEFT JOIN masterschema."merchantSettlements" ms ON mp."merchantId" = ms."merchantId" AND mp."subBillerId" = ms."subBillerId"
LEFT JOIN masterschema."settlementTats" st ON ms."settlementTatId" = st."id"
LEFT JOIN masterschema."settlementModes" sm1 ON mp."acquirerSettlementModeId" = sm1."id"
LEFT JOIN masterschema."settlementModes" sm2 ON mp."merchantSettlementModeId" = sm2."id"
LEFT JOIN masterschema."merchantCategories" mc ON mc."id" = mo."categoryId" 
LEFT JOIN masterschema."merchantSubCategories" msc ON msc."category" = mo."subCategoryId"
WHERE
   mo."id" = ANY($1)
  AND mo."isActive" = true
  AND sb."subBillerCode" = ANY($2)
  AND mp."productId" = ANY($3)
  AND mp."acquirerId" = ANY($4);
`;
    // AND mo."status" = 3
    // AND mo."status" = 3
    try {
      // const merchantArray = Array.isArray(merchantIds) ? merchantIds : [merchantIds];
      // const subBillerArray = Array.isArray(subBillerIds) ? subBillerIds : [subBillerIds];
      const errorLogs: any[] = [];
      const getMerchantAndSub: any = {};
      const merchantArray = await Promise.all(
        getCampsData.map(async (merchantIds: any) => {
          const keys = `${merchantIds.cp_merchant_id}-${merchantIds.subbiller_id}`;

          // Ensure object exists before assigning properties
          if (!getMerchantAndSub[keys]) {
            getMerchantAndSub[keys] = {
              merchantCode: merchantIds.cp_merchant_id,
              subBillerCode: merchantIds.subbiller_id,
            };
          }

          return merchantIds.cp_merchant_id;
        })
      );
      const subBillerArray = [
        ...(await getCampsData.map(
          (merchantIds: any) => merchantIds.subbiller_id
        )),
      ];
      const productArray = Array.isArray(productId) ? productId : [productId];
      const acquirerArray = Array.isArray(acquirerId)
        ? acquirerId
        : [acquirerId];

      const merchatQuery = `
      SELECT 
          mo."id",
          mo."merchantCode",
          mo."merchantLegalName",
          mo."isActive",
          mo."status"
      FROM masterschema."merchantOnboardings" mo
      WHERE 
          mo."merchantCode" = ANY($1);
    `;

      const getMerchant = await client.query(merchatQuery, [merchantArray]);

      if (getMerchant.rowCount == 0)
        return {
          status: "error",
          message: `There have no Merchant For This ${acquirerName} And ${productName} .`,
        };

      const getMerchantId = [];
      const getVerifyMerchantCodeList: any = [];
      const getBankIfNotCategory: any = [];
      for (let index = 0; index < getMerchant.rows.length; index++) {

        
        const element = getMerchant.rows[index];

        getMerchantId.push(element.id);
        if (!getVerifyMerchantCodeList.includes(element.merchantCode))
          getVerifyMerchantCodeList.push(element.merchantCode);

        let errorMessage =
          element.isActive == false ? `Merchant is InActive ` : ``;
        if (element.status !== "3")
          errorMessage +=
            element.status == "1"
              ? `Merchant status is Draft `
              : element.status == "2"
              ? `Merchant status Waiting for Approval`
              : element.status == "4"
              ? "Merchant status Rejected"
              : "";
        if (errorMessage.length !== 0)
          errorLogs.push({
            errorMessage,
            bankName: acquirerName,
            productName,
            merchantName: element.merchantLegalName,
            merchantCode: element.merchantCode,
            subBillerName: "N/A",
            subBillerCode: "N/A",
          });
      }

      const result = await client.query(query, [
        getMerchantId,
        subBillerArray,
        productArray,
        acquirerArray,
        templatesId,
      ]);

      const categoryQuery = `select * from 
masterschema."merchantCategories" where id = ANY($1)`;
      const subCategoryQuery = `select * from 
masterschema."merchantSubCategories" where id = ANY($1)`;
      const { rows: acquirerCategory }: any = await client.query(
        categoryQuery,
        [categoryId]
      );

      const { rows: acquirerSubCategory }: any = await client.query(
        subCategoryQuery,
        [subCategoryId]
      );

      //  console.log(acquirerCategory,"acquirerCategory ..");
      //  console.log(acquirerSubCategory,"subCategory ..");

      const { rows: getTotalCategory } =
        await client.query(`select "id","category","status" from 
masterschema."merchantCategories" where status = true `);

      const { rows: getTotalSubCategory } = await client.query(`select * from 
      masterschema."merchantSubCategories" where status = true `);
      for (let index = 0; index < acquirerCategory.length; index++) {
        const element = acquirerCategory[index];
        if (!acquirerCategory[index].status)
          errorLogs.push({
            errorMessage: `Need to Active This ${acquirerCategory[index].category} .`,
            bankName: acquirerName,
            productName,
            merchantName: element.merchantLegalName,
            merchantCode: element.merchantCode,
            subBillerName: "N/A",
            subBillerCode: "N/A",
          });
      }
      for (let index = 0; index < acquirerSubCategory.length; index++) {
        const element = acquirerSubCategory[index];
        if (!acquirerSubCategory[index].status)
          errorLogs.push({
            errorMessage: `Need to Active This ${acquirerSubCategory[index].subCategory}`,
            bankName: acquirerName,
            productName,
            merchantName: element.merchantLegalName,
            merchantCode: element.merchantCode,
            subBillerName: "N/A",
            subBillerCode: "N/A",
          });
      }

      // console.log(result.rows, "merchant Details ... ");

      // if (!result || result.rows.length === 0) {
      //   return {
      //     status: "error",
      //     message: `There have no Merchant And SubBiller For This ${acquirerName} And ${productName} .`,
      //   };
      // }

      // Arrays to store errors and valid merchants

      const validEntries: any[] = [];

      const errorSet = new Set<string>(); // Track unique error messages
      const foundMerchantSubPairs = new Set<string>(); // Track exact merchant-sub-biller pairs

      const foundMerchants = new Set<string>(); // Track found merchants
      const foundSubBillers = new Set<string>(); // Track found sub-billers
      const foundMerchantNames = new Map<string, string>(); // Map of merchantCode -> merchantName
      const foundSubBillerNames = new Map<string, string>(); // Map of subBillerCode -> subBillerName

      // ✅ Step 1: Collect all valid merchants & sub-billers from DB result
      for (const task of result.rows) {
        const merchantKey = task.merchantCode;
        const subBillerKey = task.subBillerCode;
        const pairKey = `${merchantKey}-${subBillerKey}`;

        foundMerchantSubPairs.add(pairKey); // Track valid pairs
        foundMerchants.add(merchantKey);
        foundSubBillers.add(subBillerKey);

        foundMerchantNames.set(merchantKey, task.merchantLegalName || "N/A");
        foundSubBillerNames.set(subBillerKey, task.subBillerName || "N/A");
      }

      interface MerchantSubBiller {
        merchantCode: string;
        subBillerCode: string;
      }

      // ✅ Explicitly cast the type of `merAndSub`
      for (const [key, merAndSub] of Object.entries(getMerchantAndSub) as [
        string,
        MerchantSubBiller
      ][]) {
        const merchantExists =
          foundMerchants.has(merAndSub.merchantCode) == false &&
          getVerifyMerchantCodeList.includes(merAndSub.merchantCode) == false
            ? false
            : true;
        const subBillerExists = foundSubBillers.has(merAndSub.subBillerCode);
        const pairExists = foundMerchantSubPairs.has(
          `${merAndSub.merchantCode}-${merAndSub.subBillerCode}`
        );

        let errorMessage = "";
        // ❌ Case 1: Both merchant and sub-biller do not exist
        if (!merchantExists && !subBillerExists) {
          errorMessage = `Merchant and Sub-biller not added  (Merchant: ${merAndSub.merchantCode}, Sub-biller: ${merAndSub.subBillerCode})`;
        }
        // ❌ Case 2: Merchant exists but sub-biller does not
        else if (merchantExists && !subBillerExists) {
          errorMessage = `Sub-biller not added  (Sub-biller: ${merAndSub.subBillerCode})`;
        }
        // ❌ Case 3: Sub-biller exists but merchant does not
        else if (!merchantExists && subBillerExists) {
          errorMessage = `Merchant not added (Merchant: ${merAndSub.merchantCode})`;
        }
        // ✅ Case 4: Both exist but the exact merchant-sub-biller pair is missing
        else if (!pairExists) {
          errorMessage = `Merchant-SubBiller pair not added (Merchant: ${merAndSub.merchantCode}, Sub-biller: ${merAndSub.subBillerCode})`;
        }

        // ✅ Avoid duplicate error messages
        if (errorMessage && !errorSet.has(errorMessage)) {
          errorSet.add(errorMessage);
          errorLogs.push({
            errorMessage,
            bankName: acquirerName,
            productName,
            merchantName:
              foundMerchantNames.get(merAndSub.merchantCode) || "N/A",
            merchantCode: merchantExists ? merAndSub.merchantCode : "N/A",
            subBillerName:
              foundSubBillerNames.get(merAndSub.subBillerCode) || "N/A",
            subBillerCode: subBillerExists ? merAndSub.subBillerCode : "N/A",
          });
        }
      }
      result.rows.forEach(async (row: any) => {
        const missingFields = [];
        const bankName =
          row.atomRefId == null
            ? ""
            : row.atomRefId.split("{}")[1].toLocaleLowerCase();
            
        if (row.fieldValues && row.isActive && row.merchantSettlementMode?.toLowerCase() !== ('Gross').toLocaleLowerCase() ) {
          const { categoryIds, subCategoryIds }: any = getAcquirerCategorySid([
            JSON.parse(row.fieldValues),
          ]);

          if (acquirerCategory && categoryIds.length > 0) {
            for (let i = 0; i < categoryIds.length; i++) {
              const getCategoryId: any = acquirerCategory.filter(
                (task: any) => task.id == categoryIds[i] && task.status == true
              );

              if (getCategoryId.length === 0) {
                const getCategory = getTotalCategory.filter(
                  (task: any) => task.id == categoryIds[i]
                );
               

                if (getCategory && getCategory.length > 0) {
                  if (row.atomRefId !== null && row.atomRefId !== "") {
 
                    getBankIfNotCategory.push(`${bankName}-${row.merchantCode}-${row.subBillerCode}`);
                  }

                  missingFields.push(
                    `We Need to configure this ${getCategory[0].category} category For ${row.productName} in Acquirer.`
                  );
                } else {
                  // Optional: Log or handle when category not found at all
                  missingFields.push(
                    `We Need to configure this category ID (${categoryIds[i]}) For ${row.productName} in Acquirer, but it's not found in the master list.`
                  );
                }
              }
            }
          }

          // if(acquirerCategory && categoryIds.length > 0 )
          // {
          //   for(let i = 0;i<categoryIds.length;i++) {
          //     const getCategoryId  :any =  acquirerCategory.filter((task:any) => task.id == categoryIds[i] && task.status == true )
          //      if(getCategoryId.length == 0) {

          //     const getCategory =  getTotalCategory.filter((task:any) => task.id == categoryIds[i])
          //         if(getCategory) {
          //           if(row.atomRefId !== null || row.atomRefId !== '' )
          //                    getBankIfNotCategory.push(bankName)

          //            missingFields.push(`We Need to configure this ${getCategory[0].category} category in Acquirer.`)
          //           }
          //      }

          //   }
          // }

          // Sub-category validation
          if (acquirerSubCategory && subCategoryIds.length > 0) {
            for (let i = 0; i < subCategoryIds.length; i++) {
              const getSubCategoryId: any = acquirerSubCategory.filter(
                (task: any) => task.id == subCategoryIds[i] && task.status == true
              );

              if (getSubCategoryId.length === 0) {
                const getSubCategory = getTotalSubCategory.filter(
                  (task: any) => task.id == subCategoryIds[i]
                );

                if (getSubCategory && getSubCategory.length > 0) {
                  if (row.atomRefId !== null && row.atomRefId !== "") {
                    getBankIfNotCategory.push(
                      `${bankName}-${row.merchantCode}-${row.subBillerCode}`
                    );
                  }

                  missingFields.push(
                    `We Need to configure this ${getSubCategory[0].subCategory} sub category For ${row.productName} in Acquirer.`
                  );
                } else {
                  missingFields.push(
                    `We Need to configure this sub category ID (${subCategoryIds[i]}) For ${row.productName} in Acquirer, but it's not found in the master list.`
                  );
                }
              }
            }
          }
        }

        // if (row.reconConfigStatus !== "Approved" )
        //   missingFields.push("Need to Approved recon Config Status ");
        // if (row.reconConfigApprovalStatus !== "Approved")
        //   missingFields.push("Need to Approved recon Config Approval Status");
        if (!row.merchantPricingIsActive)
          missingFields.push("Merchant Product Pricing is InActive .");
        // if (row.reconConfigStatus == null)
        //   missingFields.push(
        //     "Subbiller not configured for the specific Template "
        //   );
        if (
          row.reconConfigStatus == "Waiting for Approval" ||
          row.reconConfigApprovalStatus == "Waiting for Approval"
        )
          missingFields.push(
            "The Subbiller configuration Waiting for Approval "
          );
        if (!row.merchantCode) missingFields.push("merchantCode");
        if (!row.subBillerCode) missingFields.push("subBillerCode");
        if (!row.productName) missingFields.push("productName");
        if (!row.settlementTat) missingFields.push("settlementTat");
        if (row.dmoStatus) {
          if(["TDEACTIVE","PDEACTIVE"].includes(row?.dmoStatus || "")) {
             missingFields.push(`The DMO Status is ${row?.dmoStatus}`)
          }
        } 
        // if (!row.fundingBank) missingFields.push("fundingBank");
        if (!row.fieldValues) {
       const atomPart =
  row.atomRefId && row.atomRefId.includes("{}")
    ? row.atomRefId.split("{}")[1] || ""
    : "";

const pricingKey = `${row.productName}-${atomPart}`;
          const acqProductConfig = getAcqCatAndSubId?.[pricingKey];
          // console.log({row,acqProductConfig,getAcqCatAndSubId});
          
          if (
            row.isActive &&
            row.merchantSettlementMode?.toLowerCase() === "gross" 
          ) {
            // For GROSS settlement, build dummy pricing even when acquirer category/subCategory
            // doesn't include merchant category/subCategory by falling back to 0.
            const merCatId = row.merchantCategoryId;
            const merSubCatId = row.merchantSubCategoryId;

            const catInAcq =  acqProductConfig ? acqProductConfig.categoryId?.includes(merCatId) : 0
            const subCatInAcq = acqProductConfig ? acqProductConfig.subCategoryId?.includes(merSubCatId) : 0
            const resolvedCatId = catInAcq ? merCatId : 0;
            const resolvedSubCatId = subCatInAcq ? merSubCatId : 0;
            const dummySlabKey = `TransactionFeeiscategorySlab${resolvedCatId}`;

            const dummySubCategory = [
              {
                id: resolvedSubCatId,
                gst: "0",
                flat: "0",
                type: "value",
                symbol: ">",
                operator: "greaterthan",
                surcharge: "no",
                percentage: "",
                greaterthan: "0",
                subCategoryId: resolvedSubCatId,
              },
            ];

            const dummySlab: any = {
              id: resolvedCatId,
              gst: "0",
              flat: "0",
              type: "value",
              symbol: ">",
              operator: "greaterthan",
              surcharge: "no",
              categoryId: resolvedCatId,
              percentage: "",
              greaterthan: "0",
              isMandatory: true,
              subCategory: dummySubCategory,
              categorySlab: [],
            };

            row._dummyFieldValues = JSON.stringify({
              productId: row.productParentId ?? row.productId,
              serviceId: row.productId,
              [dummySlabKey]: [dummySlab],
            });
          } else {
            missingFields.push(`${row.productName} Merchant Pricing Details`);
          }
        }
        if (row.acquirerSettlementMode == null)
          missingFields.push("acquirerSettlementMode");
        if (row.merchantSettlementMode == null)
          missingFields.push("merchantSettlementMode");
        // if (!row.beneficiaryCode) missingFields.push("beneficiaryCode");
        if (!row.cutOffTime) missingFields.push("cutOffTime");
        if (missingFields.length > 0) {
          // add only if atom bank for ignore the transaction for providing bank
          if (
            typeof row.atomRefId === "string" &&
            row.atomRefId.includes("{}")
          ) {
               getBankIfNotCategory.push(`${bankName}-${row.merchantCode}-${row.subBillerCode}`);
          }

          // Log error if any field is missing
          errorLogs.push({
            errorMessage: `Missing fields: ${missingFields.join(", ")}`,
            bankName:
              bankName == ""
                ? acquirerName || "N/A"
                : ` ${acquirerName}-${bankName}` || "N/A",
            productName: productName || "N/A",
            merchantName: row.merchantLegalName || "N/A",
            merchantCode: row.merchantCode || "N/A",
            subBillerName: row.subBillerName || "N/A",
            subBillerCode: row.subBillerCode || "N/A",
          });
        } else if (row.merchantStatus == "3" && row.merchantActive) {
          // Only add valid entries to final response
 function pushValidEntry() {
  const resolvedFieldValues = row.fieldValues ?? row._dummyFieldValues ?? null;
 validEntries.push({
            service: row.productName,
            atomBankName: bankName,
            merchantId: row.merchantCode,
            subBillerId: row.subBillerCode,
            merchantDBId: row.merchantId,
            subBillerName: row.subBillerName,
            merchantName: row.merchantLegalName,
            subBillerDBId: row.subBillerId,
            productId: row.productId,
            acquirerId: row.acquirerId,
            settlementTat: row.settlementTat,
            acquirerSettlementMode: row.acquirerSettlementMode,
            merchantSettlementMode: row.merchantSettlementMode,
            fundingBank: row.fundingBank || 3,
            beneficiaryCode: row.beneficiaryCode,
            cutOffTime: row.cutOffTime,
            isAmcCodeExists: false,
            amcCodes: [],
            allowsWeekendSettlement:
              row.weekEndSettlement == "1" ? true : false,
            isHoliday: row.isHoliday,
            weekEndDay: row.weekEndDay,
            merchantFlatFee: resolvedFieldValues
              ? JSON.parse(resolvedFieldValues)
              : null,
          });
}
const length = Object.keys(getAtomBankMerSub).length;
if (length > 0 ) {
  
  const key = `${row.merchantCode}-${row.subBillerCode}`;
  // Safe string normalize helper
function normalize(value?: string): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

const atomEntry = getAtomBankMerSub?.[key];
const safeBankName = normalize(bankName);

const hasMatch =
  Array.isArray(atomEntry?.bankName) &&
  atomEntry.bankName.some((b: string) => normalize(b) === safeBankName);

  if(hasMatch)
     {
      if(!verifyAtomBankAfterPricing[key]){
        verifyAtomBankAfterPricing[key] = {
           merchantId: row.merchantCode,
          subBillerId: row.subBillerCode,
          bankName:[safeBankName],
          onboardingBank:[]
        }}
      else {
        if(!verifyAtomBankAfterPricing[key].bankName.includes(safeBankName))verifyAtomBankAfterPricing[key].bankName.push(safeBankName)
      }

       pushValidEntry() 
      }
  }
else {   
  pushValidEntry()
}

        }
      });
      // Store error logs in the database
      if (errorLogs.length > 0) {
        await ErrorLog.bulkCreate(errorLogs);
      }

      // if (validEntries.length == 0) {
      //   return { status: "error", message: "No subBiller pricing configured for the specified Acquirer and Product ." };
      // }


      return {
        status: "success",
        validEntries,
        getBankIfNotCategory,
        verifyAtomBankAfterPricing,
        ...(errorLogs.length > 0 && {
          message: "Some entries were removed due to missing data.",
          errorLogs,
        }),
      };
    } catch (error: any) {
      console.log(error);

      return this.handleError("getTheMerchantPricingDetails", error);
    }
  }

  async getAmcCodeMappingAndValidate(
    merchantCodes: any[],
    subBillerCodes: any[],
    validEntries: any[]
  ) {
    try {
      // Remove duplicates from merchantCodes and subBillerCodes
      const uniqueMerchantCodes = [...new Set(merchantCodes)];
      const uniqueSubBillerCodes = [...new Set(subBillerCodes)];

      if (uniqueMerchantCodes.length === 0 || uniqueSubBillerCodes.length === 0) {
        return {
          status: "success",
          amcCodeMapping: {},
          validEntries,
        };
      }

      const merchantQuery = `
        SELECT 
          mo."id",
          mo."merchantCode",
          mo."merchantLegalName"
        FROM masterschema."merchantOnboardings" mo
        WHERE 
          mo."merchantCode" = ANY($1);
      `;

      const getMerchant = await client.query(merchantQuery, [uniqueMerchantCodes]);
      
      if (getMerchant.rowCount === 0) {
        return {
          status: "success",
          amcCodeMapping: {},
          validEntries,
        };
      }

      const merchantIdMap = new Map<string, number>();
      const merchantNameMap = new Map<string, string>();
      getMerchant.rows.forEach((row: any) => {
        merchantIdMap.set(row.merchantCode, row.id);
        merchantNameMap.set(row.merchantCode, row.merchantLegalName || "N/A");
      });

      const merchantIds = Array.from(merchantIdMap.values());

      // Query to get split settlement AMC codes
      const amcCodeQuery = `
        SELECT
          mo."merchantCode",
          sb."subBillerCode",
          ms."hasSplitSettlement",
          ms."skipAmcCheck",
          rasc."amcCode",
          mss."accountNo",
          rasc."fundName"

        FROM masterschema."merchantSettlements" ms
        LEFT JOIN masterschema."merchantOnboardings" mo ON ms."merchantId" = mo."id"
        LEFT JOIN masterschema."subBillers" sb ON ms."subBillerId" = sb."id"
        LEFT JOIN masterschema."merchantSplitSettlements" mss ON ms."id" = mss."settlementId" AND mss."deletedAt" IS NULL
        LEFT JOIN masterschema."rtaAmcSplitConfigs" rasc ON mss."rtaAmcSplitConfigId" = rasc."id"
        WHERE
          mo."id" = ANY($1)
          AND sb."subBillerCode" = ANY($2)
          AND ms."hasSplitSettlement" = true;
      `;

      const amcCodeResult = await client.query(amcCodeQuery, [
        merchantIds,
        uniqueSubBillerCodes,
      ]);

      // Build AMC code mapping grouped by merchant-sub-biller pair
      const amcCodeMapping: any = {};

      const upsertAmcEntry = (list: any[], code?: string | null, accountNo?: string | null, fundName?: string | null) => {
        if (!code) return;
        const normalized = code.toLowerCase().trim();

        const existing = list.find((entry: any) => {
          if (!entry) return false;
          if (typeof entry === "string") {
            return entry.toLowerCase().trim() === normalized;
          }
          return (
            typeof entry === "object" &&
            entry.code &&
            entry.code.toLowerCase().trim() === normalized
          );
        });

        if (!existing) {
          list.push({
            code,
            accountNo: accountNo || null,
            fundName: fundName || null,
          });
        } else if (typeof existing === "object") {
          if (!existing.accountNo && accountNo) {
            existing.accountNo = accountNo;
          }
          if (!existing.fundName && fundName) {
            existing.fundName = fundName;
          }
        }
      };

      // Process query results and update validEntries
      amcCodeResult.rows.forEach((row: any) => {
        if (row.merchantCode && row.subBillerCode && row.hasSplitSettlement) {
          const key = `${row.merchantCode}-${row.subBillerCode}`;
          
          // Build amcCodeMapping for backward compatibility
          if (!amcCodeMapping[key]) {
            amcCodeMapping[key] = {
              merchantId: row.merchantCode,
              subBillerId: row.subBillerCode,
              amcCodes: [],
              hasSplitSettlement: row.hasSplitSettlement,
              skipAmcCheck: !!row.skipAmcCheck,
            };
          } else if (row.skipAmcCheck) {
            amcCodeMapping[key].skipAmcCheck = true;
          }


          // Add AMC code to mapping if it exists and not already present (case-insensitive)
          if (row.amcCode) {
            upsertAmcEntry(
              amcCodeMapping[key].amcCodes,
              row.amcCode,
              row.accountNo,
              row.fundName
            );
          }

          // Update validEntries array - find all matching entries and update them
          const matchingEntries = validEntries.filter(
            (entry: any) =>
              entry.merchantId === row.merchantCode &&
              entry.subBillerId === row.subBillerCode
          );

          // Update all matching entries
          matchingEntries.forEach((matchingEntry: any) => {
            // Set isAmcCodeExists to true if split settlement exists
            matchingEntry.isAmcCodeExists = true;

            // Add AMC code to validEntries if it exists and not already present (case-insensitive)
            if (row.amcCode) {
              if (!Array.isArray(matchingEntry.amcCodes)) {
                matchingEntry.amcCodes = [];
              }
              upsertAmcEntry(
                matchingEntry.amcCodes,
                row.amcCode,
                row.accountNo,
                row.fundName
              );
            }
          });
        }
      });

      return {
        status: "success",
        amcCodeMapping,
        validEntries,
      };
    } catch (error: any) {
      console.error("Error in getAmcCodeMappingAndValidate:", error);
      return {
        status: "error",
        message: `Error fetching AMC code mapping: ${error.message}`,
        amcCodeMapping: {},
        validEntries: validEntries || [],
      };
    }
  }

  getMerAndSubAndAcq = async (req: any, res: any) => {
    try {
      const acqAndProduct = `
  SELECT jsonb_agg(
    jsonb_build_object(
      'acquirerName', acq."acquirerName",
      'isActive', acq."isActive",
      'products', (
        SELECT jsonb_agg(
          jsonb_build_object('productName', p."productName")
        )
        FROM masterschema."acquirerProductPricings" pa
        JOIN masterschema."products" p ON pa."productId" = p."id"
        WHERE pa."acquirerId" = acq."id"
          AND pa."isActive" = true
          AND p."productType" = 2
      )
    )
  ) AS result
  FROM masterschema."acquirerOnboardings" acq
  WHERE acq."isActive" = true
    AND acq."status" = 3
    AND EXISTS (
      SELECT 1
      FROM masterschema."acquirerProductPricings" pa
      JOIN masterschema."products" p ON pa."productId" = p."id"
      WHERE pa."acquirerId" = acq."id"
        AND pa."isActive" = true
        AND p."productType" = 2
    );
`;

      const merAndSubQuery = `
SELECT jsonb_agg(
  jsonb_build_object(
    'merchantCode', mo."merchantCode", 
    'merchantName', mo."merchantLegalName",
    'subBillers', COALESCE(sb.subBillers, '[]'::jsonb)
  )
) AS result
FROM masterschema."merchantOnboardings" mo
JOIN (
  SELECT "merchantId", 
         jsonb_agg(jsonb_build_object(
           'subBillerCode', "subBillerCode",
           'subBillerName', "subBillerName"
         )) AS subBillers
  FROM masterschema."subBillers"
  GROUP BY "merchantId"
) sb ON mo."id" = sb."merchantId" AND  mo."isActive" = true  AND mo."status" = 3;
`;

      const getMerAndSubList = await client.query(merAndSubQuery);
      const getAcqAndProductList = await client.query(acqAndProduct);

      // if( getAcqAndProductList.length == 0) return {status:false,message:"there have no data Found at Acquirer And Product ." ,data:[]}
      // if(getMerAndSubList.rows.length == 0 ) return {status:false,message:"there have no data Found at Merchant  And SubBiller .",data:[]}
      res.json({
        status: true,
        message: "Get Data SuccessFully",
        data: {
          getMerAndSubList: {
            message:
              getMerAndSubList.rows.length == 0
                ? "there have no data Found at Merchant  And SubBiller ."
                : "Get Data SuccessFully . ",
            list:
              getMerAndSubList.rows.length == 0
                ? []
                : getMerAndSubList.rows[0].result,
          },
          getAcqAndProductList: {
            message:
              getAcqAndProductList.rows.length == 0
                ? "there have no data Found at Acquirer And Product ."
                : "Get Data SuccessFully . ",
            list:
              getAcqAndProductList.rows.length == 0
                ? []
                : getAcqAndProductList.rows[0].result,
          },
        },
      });
    } catch (error: any) {
      res.json({ status: false, message: error.message });
      console.log(error);
    }
  };

  private handleError(method: string, error: any) {
    console.error(`❌ Error in ${method}:`, error.message);
    return {
      status: "error",
      message: `An error occurred in ${method}.`,
      error: error.message,
    };
  }

  checkMerchantAndSubForTaskUpdating = (newTask: any[], oldTask: any[]) => {
    try {
      const uniqueMerchants = new Set();
      const isEqual = require("lodash.isequal"); // npm install lodash.isequal

      let checkIsFalse = true;

      for (let i = 0; i < newTask.length; i++) {
        const element = newTask[i];

        oldTask.forEach((item, index) => {
          const keysToDelete = [
            "merchantFlatPrice",
            "merchantAcquirerFee",
            "successFulTransactionCount",
            "totalAmountWithPricesDetails",
            "totalAmountWithoutPriceDetails",
            "calcAmountForMerchantVol",
          ];

          for (const key of keysToDelete) {
            if (key in item) delete item[key];
            if (key in element) delete element[key]; // if needed for both
          }

          if (
            item.merchantId !== element.merchantId ||
            item.subBillerId !== element.subBillerId ||
            item.atomBankName !== element.atomBankName ||
            item.service !== element.service
          )
            return;
          uniqueMerchants.add(item.merchantId);
          const isSame = isEqual(element, item);
          if (!isSame) {
            // Log exact mismatched fields
            const diffKeys = Object.keys(element).filter(
              (key) => !isEqual(element[key], item[key])
            );

            // diffKeys.forEach((key) => {
            //   console.log(`🔍 Field mismatch: '${key}'`);
            //   console.log(
            //     `   👉 newTask[${i}][${key}]:`,item.merchantId,element.subBillerId, element.atomBankName ,
            //     JSON.stringify(element[key], null, 2)
            //   );
            //   console.log(
            //     `   👉 oldTask[${index}][${key}]:`,
            //     JSON.stringify(item[key], null, 2)
            //   );
            // });

            // console.log(`❌  Mismatch found in oldTask[${index}]`);
            checkIsFalse = false;
          } else {
            // console.log(`✅ oldTask[${index}] is exactly same`);
          }
        });
      }

      if (!checkIsFalse) return { checkIsFalse };

      // ✅ Now add entries from oldTask that are not present in newTask
      const mergedData = [...newTask]; // Clone base array

      oldTask.forEach((anotherItem) => {
        const exists = newTask.some(
          (oneItem) =>
            oneItem.merchantId == anotherItem.merchantId &&
            oneItem.subBillerId == anotherItem.subBillerId &&
            oneItem.atomBankName == anotherItem.atomBankName &&
            oneItem.service == anotherItem.service
        );
        uniqueMerchants.add(anotherItem.merchantId);
        if (!exists) {
          console.log(
            `➕ Adding missing item: merchantId=${anotherItem.merchantId}, subBillerId=${anotherItem.subBillerId}`
          );
          mergedData.push(anotherItem);
        }
      });

      // ✅ `mergedData` is your final result with all matched and unmatched data
      console.log(`\nFinal merged data count: ${mergedData.length}`);
      return { checkIsFalse, mergedData, merchantCount: uniqueMerchants.size };
    } catch (error) {
      throw error;
    }
  };
}

const merchantAndSubBiller = new MerchantAndSubBiller();
export default merchantAndSubBiller;
