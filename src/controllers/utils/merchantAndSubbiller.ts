import client from "../../database/pgDatabaseForMaster";
import { getAcquirerCategorySid } from "../../helpers/reconPricingCalculate";
import ErrorLog from "../../database/models/errorLogs"; // Adjust import path as needed

const TEMP_TXN_LEVEL_AMC_MID = "991706";
const TEMP_TXN_LEVEL_AMC_SIDS = new Set(["772806", "773970"]);
const TEMP_TXN_LEVEL_AMC_VENDORS = new Set(["RBL-CC", "RBL-DC"]);
const TEMP_TXN_LEVEL_AMC_PRODUCTS = new Set(["CC", "DC"]);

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
    getAtomBankMerSub: any,
    getAcqCatAndSubId: any
  ) {

    const verifyAtomBankAfterPricing: any = {}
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
  ms."enableImpsSettlement",
  ms."impsBeneficiaryCode",
  ms."cutOffTime",
  ms."splitFundingByVendorId",
  ms."vendorFundingProductPreferences",
  st."settlementTat",
  ms."isHoliday",
  ms."weekEndSettlement",
  ms."weekEndDay",
  ms."id" AS "settlementId",
  ms."productName" AS "settlementProductName",
  mp."acquirerSettlementModeId",
  mp."merchantSettlementModeId",
  sm1."settlementMode" AS "acquirerSettlementMode",
  sm2."settlementMode" AS "merchantSettlementMode",
  rcm."reconConfigStatus",
  rcm."reconConfigApprovalStatus",
  msc."subCategory",
  mc."category",
  mc."id" AS "merchantCategoryId",
  msc."category" AS "merchantSubCategoryId",
  mp."cardVariantId",
  cv."productName" AS "cardVariantName"
FROM masterschema."merchantProductPricings" mp
LEFT JOIN masterschema."merchantOnboardings" mo
  ON mo."id" = mp."merchantId"
LEFT JOIN masterschema."subBillers" sb
  ON sb."id" = mp."subBillerId"
LEFT JOIN masterschema."reconConfigMappings" rcm
  ON rcm."merchantId" = mo."id"
 AND rcm."subBillerId" = sb."id"
 AND rcm."templateId" = $5
LEFT JOIN masterschema."products" p
  ON p."id" = mp."productId"
LEFT JOIN masterschema."products" cv
  ON cv."id" = mp."cardVariantId" 
LEFT JOIN masterschema."merchantSettlements" ms
  ON ms."id" = (
      SELECT ms1."id"
      FROM masterschema."merchantSettlements" ms1
      WHERE ms1."merchantId" = mp."merchantId"
        AND ms1."subBillerId" = mp."subBillerId"
        AND (
              (
                ms1."productName" = ANY($6::text[])
                AND ms1."isActive" = true
              )
           OR ms1."type" = 'DEFAULT'
        )
      ORDER BY
        CASE
          WHEN ms1."productName" = ANY($6::text[]) 
               AND ms1."isActive" = true THEN 1
          WHEN ms1."type" = 'DEFAULT' THEN 2
          ELSE 3
        END,
        ms1."id"
      LIMIT 1
  )

LEFT JOIN masterschema."settlementTats" st
  ON ms."settlementTatId" = st."id"
LEFT JOIN masterschema."settlementModes" sm1
  ON mp."acquirerSettlementModeId" = sm1."id"
LEFT JOIN masterschema."settlementModes" sm2
  ON mp."merchantSettlementModeId" = sm2."id"
LEFT JOIN masterschema."merchantCategories" mc
  ON mc."id" = mo."categoryId"
LEFT JOIN masterschema."merchantSubCategories" msc
  ON msc."category" = mo."subCategoryId"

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
      const productNameArray = Array.isArray(productName)
        ? productName
        : [productName];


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
        productNameArray,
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

      let onboardingBankAtom = true
      result.rows.forEach(async (row: any) => {
        if(row.cardVariantId !== null){
          row.parentService = row.productName 
          row.productName = row.cardVariantName 
        }else{
          row.parentService = null 
        }
       onboardingBankAtom = true
        const missingFields = [];
        const bankName =
          row.atomRefId == null
            ? ""
            : row.atomRefId.split("{}")[1].toLocaleLowerCase();
         const checkIsCategory = row.merchantSettlementMode?.toLowerCase() !== ('Gross').toLocaleLowerCase() || row.acquirerSettlementMode?.toLowerCase() !== ('Gross').toLocaleLowerCase()
   const atomPart =
  row.atomRefId && row.atomRefId.includes("{}")
    ? row.atomRefId.split("{}")[1] || ""
    : "";
const isVariant = row.cardVariantId !== null;
// productName is already the variant name for variants, so this is the variant's own key
const acqConfig = getAcqCatAndSubId?.[`${row.productName}-${atomPart}`];
         if (row.fieldValues && row.isActive && checkIsCategory ) {
          const { categoryIds, subCategoryIds }: any = getAcquirerCategorySid([
            JSON.parse(row.fieldValues),
          ]);
        
          if (isVariant) {
            // Acquirer variant configuration is optional
            if (acqConfig) {
              const acqCats = (acqConfig.categoryId ?? []).map(Number);
              const acqSubCats = (acqConfig.subCategoryId ?? []).map(Number);

              // Validate merchant categories only when acquirer variant exists
              const missingCategories = categoryIds.filter(
                (id: any) => !acqCats.includes(Number(id))
              );

              const missingSubCategories = subCategoryIds.filter(
                (id: any) => !acqSubCats.includes(Number(id))
              );

              if (missingCategories.length > 0) {
                onboardingBankAtom = false;

                const names = missingCategories
                  .map(
                    (id: any) =>
                      getTotalCategory.find((x: any) => x.id == id)?.category ??
                      `ID ${id}`
                  )
                  .join(", ");

                missingFields.push(
                  `Card Variant ${row.productName} category mismatch. Missing in Acquirer Variant Configuration: ${names}`
                );
              }

              if (missingSubCategories.length > 0) {
                onboardingBankAtom = false;

                const names = missingSubCategories
                  .map(
                    (id: any) =>
                      getTotalSubCategory.find((x: any) => x.id == id)?.subCategory ??
                      `ID ${id}`
                  )
                  .join(", ");

                missingFields.push(
                  `Card Variant ${row.productName} sub category mismatch. Missing in Acquirer Variant Configuration: ${names}`
                );
              }
            }

            // If acqConfig does not exist, skip variant category/subcategory validation.
          } else {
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
     
          
        }

        // if (row.reconConfigStatus !== "Approved" )
        //   missingFields.push("Need to Approved recon Config Status ");
        // if (row.reconConfigApprovalStatus !== "Approved")
        //   missingFields.push("Need to Approved recon Config Approval Status");
      //  const isVariant = row.cardVariantId !== null;
        if (!row.merchantPricingIsActive) {
          if (isVariant) return;   // inactive variant: nothing to validate or emit
          missingFields.push("Merchant Product Pricing is InActive .");
        }
        if (row.reconConfigStatus == null)
          missingFields.push(
            "Subbiller not configured for the specific Template "
          );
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
        if (!row.fundingBank) missingFields.push("fundingBank");
        if (!row.fieldValues) {
//        const atomPart =
//   row.atomRefId && row.atomRefId.includes("{}")
//     ? row.atomRefId.split("{}")[1] || ""
//     : "";

// const pricingKey = `${row.productName}-${atomPart}`;
          // const acqProductConfig = getAcqCatAndSubId?.[pricingKey];
          const acqProductConfig = acqConfig;
          if (
            row.isActive &&
            row.merchantSettlementMode?.toLowerCase() === "gross" &&
            acqProductConfig
          ) {
            // Build dummy pricing using merchant's category/subCategory from the row,
            // but only if the category is present in the acquirer's configured list.
            const merCatId = row.merchantCategoryId;
            const merSubCatId = row.merchantSubCategoryId;
            
              
            const catInAcq = acqProductConfig.categoryId?.includes(merCatId);
            const subCatInAcq = acqProductConfig.subCategoryId?.includes(merSubCatId);

            if (catInAcq) {
              const dummySlabKey = `TransactionFeeiscategorySlab${merCatId}`;

              const dummySubCategory = subCatInAcq
                ? [
                    {
                      id: merSubCatId,
                      gst: "0",
                      flat: "0",
                      type: "value",
                      symbol: ">",
                      operator: "greaterthan",
                      surcharge: "no",
                      percentage: "",
                      greaterthan: "0",
                      subCategoryId: merSubCatId,
                    },
                  ]
                : [];

              const dummySlab: any = {
                id: merCatId,
                gst: "0",
                flat: "0",
                type: "value",
                symbol: ">",
                operator: "greaterthan",
                surcharge: "no",
                categoryId: merCatId,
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
             onboardingBankAtom = false 
              missingFields.push(`${row.category} Need to add this category in Acquirer Pricing for providing Merchant Pricing Details for ${row.productName} .` );
            }
          } else {
            if(!acqProductConfig)
           {
            if (!isVariant) {
              onboardingBankAtom = false;
              missingFields.push(`Acquirer Pricing need to be configured for ${row.productName}`);
            }
          }
          if(row.merchantSettlementMode?.toLowerCase() === "net" && !row.fieldValues && row.isActive) {
             missingFields.push(`Merchant Pricing need to be configured for ${row.productName}`)
          }
          }
        }
        if (row.acquirerSettlementMode == null)
          missingFields.push("acquirerSettlementMode");
        if (row.merchantSettlementMode == null)
          missingFields.push("merchantSettlementMode");
        if (!row.beneficiaryCode) missingFields.push("beneficiaryCode");
        if (row.enableImpsSettlement === true && !String(row.impsBeneficiaryCode || "").trim()) {
          missingFields.push("impsBeneficiaryCode");
        }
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
              parentService: row.parentService,
              atomBankName: bankName,
              merchantId: row.merchantCode,
              subBillerId: row.subBillerCode,
              settlementId: row.settlementId,
              merchantDBId: row.merchantId,
              subBillerName: row.subBillerName,
              merchantName: row.merchantLegalName,
              subBillerDBId: row.subBillerId,
              productId: row.productId,
              acquirerId: row.acquirerId,
              settlementTat: row.settlementTat,
              acquirerSettlementMode: row.acquirerSettlementMode,
              merchantSettlementMode: row.merchantSettlementMode,
              fundingBank: row.fundingBank,
              beneficiaryCode: row.beneficiaryCode,
              enableImpsSettlement: row.enableImpsSettlement === true,
              cutOffTime: row.cutOffTime,
              isAmcCodeExists: false,
              amcCodes: [],
              allowsWeekendSettlement:
                row.weekEndSettlement == "1" ? true : false,
              splitFundingByVendorId:
                row.splitFundingByVendorId === true ||
                row.splitFundingByVendorId === 1 ||
                row.splitFundingByVendorId === "true",
              vendorFundingProductPreferences: Array.isArray(
                row.vendorFundingProductPreferences
              )
                ? row.vendorFundingProductPreferences
                : [],
              isHoliday: row.isHoliday,
              weekEndDay: row.weekEndDay,
              merchantFlatFee: resolvedFieldValues
                ? JSON.parse(resolvedFieldValues)
                : null,
            });
          }
          const length = Object.keys(getAtomBankMerSub).length;
          if (length > 0) {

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

            if (hasMatch) {
              if (!verifyAtomBankAfterPricing[key]) {
                verifyAtomBankAfterPricing[key] = {
                  merchantId: row.merchantCode,
                  subBillerId: row.subBillerCode,
                  bankName: [safeBankName],
                  onboardingBank: !onboardingBankAtom ? [safeBankName] : [] 
                }
              }
              else {
                if (!verifyAtomBankAfterPricing[key].bankName.includes(safeBankName)) verifyAtomBankAfterPricing[key].bankName.push(safeBankName)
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
      const merchantActiveVariants = result.rows
        .filter((r: any) => r.cardVariantId !== null && r.merchantPricingIsActive)
        .map((r: any) => ({
          merchantId: r.merchantCode,
          subBillerId: r.subBillerCode,
          parentService: r.parentService,   // still the parent name at this point
          service: r.cardVariantName,
        }));

      return {
        status: "success",
        validEntries,
        getBankIfNotCategory,
        verifyAtomBankAfterPricing,
        merchantActiveVariants,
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

  isTempFcapRblTxnLevelAmcRow = (row: any) => {
    const mid = String(row?.cp_merchant_id || row?.merchantId || "").trim();
    const sid = String(row?.subbiller_id || row?.subBillerId || "").trim();
    const vendor = String(row?.vendor_id || "").trim().toUpperCase();
    return (
      mid === TEMP_TXN_LEVEL_AMC_MID &&
      TEMP_TXN_LEVEL_AMC_SIDS.has(sid) &&
      TEMP_TXN_LEVEL_AMC_VENDORS.has(vendor)
    );
  };

  isTempFcapRblTxnLevelAmcScope = (
    acquirerName: any,
    productName: any,
    getCampsData: any[] = []
  ) => {
    const product = String(productName || "").trim().toUpperCase();
    const acquirer = String(acquirerName || "").trim().toUpperCase();
    if (!TEMP_TXN_LEVEL_AMC_PRODUCTS.has(product)) return false;
    if (!acquirer.includes("RBL")) return false;
    return (getCampsData || []).some((row: any) =>
      this.isTempFcapRblTxnLevelAmcRow(row)
    );
  };

  isTempFcapRblTxnLevelAmcEntry = (entry: any) =>
    String(entry?.merchantId || "").trim() === TEMP_TXN_LEVEL_AMC_MID &&
    TEMP_TXN_LEVEL_AMC_SIDS.has(String(entry?.subBillerId || "").trim());

  applySidSkipAmcCheck = async (
    merchantIds: number[],
    uniqueSubBillerCodes: string[],
    amcCodeMapping: any
  ) => {
    if (!amcCodeMapping || Object.keys(amcCodeMapping).length === 0) return;
    if (!merchantIds.length || !uniqueSubBillerCodes.length) return;
    const skipFlagResult = await client.query(
      `
      SELECT mo."merchantCode", sb."subBillerCode"
      FROM masterschema."merchantSettlements" ms
      JOIN masterschema."merchantOnboardings" mo
        ON ms."merchantId" = mo."id"
      JOIN masterschema."subBillers" sb
        ON ms."subBillerId" = sb."id"
      WHERE mo."id" = ANY($1)
        AND sb."subBillerCode" = ANY($2)
        AND ms."hasSplitSettlement" = true
        AND ms."skipAmcCheck" = true
        AND ms."deletedAt" IS NULL
      `,
      [merchantIds, uniqueSubBillerCodes]
    );
    skipFlagResult.rows.forEach((row: any) => {
      const key = `${row.merchantCode}-${row.subBillerCode}`;
      if (amcCodeMapping[key]) {
        amcCodeMapping[key].skipAmcCheck = true;
      }
    });
  };

  async getAmcCodeMappingAndValidate(
    merchantCodes: any[],
    subBillerCodes: any[],
    validEntries: any[],
    context: {
      getCampsData?: any[];
      acquirerName?: string;
      productName?: string;
    } = {}
  ) {
    try {
      const useTxnLevel = this.isTempFcapRblTxnLevelAmcScope(
        context.acquirerName,
        context.productName,
        context.getCampsData || []
      );

      if (!useTxnLevel) {
        return this.getAmcCodeMappingAndValidateAll(
          merchantCodes,
          subBillerCodes,
          validEntries
        );
      }

      const fcapEntries = (validEntries || []).filter((entry: any) =>
        this.isTempFcapRblTxnLevelAmcEntry(entry)
      );
      const otherEntries = (validEntries || []).filter(
        (entry: any) => !this.isTempFcapRblTxnLevelAmcEntry(entry)
      );

      let amcCodeMapping: any = {};

      if (fcapEntries.length > 0) {
        const batchAmcCodes = (context.getCampsData || [])
          .filter((row: any) => this.isTempFcapRblTxnLevelAmcRow(row))
          .map((row: any) => row.amc_code)
          .filter(Boolean);
        const txnResult = await this.getAmcCodeMappingAndValidateTxnLevel(
          [TEMP_TXN_LEVEL_AMC_MID],
          [...TEMP_TXN_LEVEL_AMC_SIDS],
          fcapEntries,
          batchAmcCodes
        );
        amcCodeMapping = {
          ...amcCodeMapping,
          ...(txnResult.amcCodeMapping || {}),
        };
      }

      if (otherEntries.length > 0) {
        const otherMerchantCodes = [
          ...new Set(otherEntries.map((entry: any) => entry.merchantId)),
        ];
        const otherSubBillerCodes = [
          ...new Set(otherEntries.map((entry: any) => entry.subBillerId)),
        ];
        const oldResult = await this.getAmcCodeMappingAndValidateAll(
          otherMerchantCodes,
          otherSubBillerCodes,
          otherEntries
        );
        amcCodeMapping = {
          ...amcCodeMapping,
          ...(oldResult.amcCodeMapping || {}),
        };
      }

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

  async getAmcCodeMappingAndValidateAll(
    merchantCodes: any[],
    subBillerCodes: any[],
    validEntries: any[]
  ) {
    try {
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
      getMerchant.rows.forEach((row: any) => {
        merchantIdMap.set(row.merchantCode, row.id);
      });

      const merchantIds = Array.from(merchantIdMap.values());

      const settlementIds = [
        ...new Set(
          validEntries
            .map((entry: any) => entry.settlementId)
            .filter(Boolean)
        ),
      ];
      if (settlementIds.length === 0) {
        return {
          status: "success",
          amcCodeMapping: {},
          validEntries,
        };
      }

      const amcCodeQuery = `
          SELECT
            mo."merchantCode",
            sb."subBillerCode",
            ms."id" AS "settlementId",
            ms."productName",
            ms."hasSplitSettlement",
            ms."skipAmcCheck",
            rasc."amcCode",
            mss."accountNo",
            mss."impsBeneficiaryCode",
            rasc."fundName"
          FROM masterschema."merchantSettlements" ms
          LEFT JOIN masterschema."merchantOnboardings" mo
            ON ms."merchantId" = mo."id"
          LEFT JOIN masterschema."subBillers" sb
            ON ms."subBillerId" = sb."id"
          LEFT JOIN masterschema."merchantSplitSettlements" mss
            ON ms."id" = mss."settlementId"
          AND (
                (
                  ms."type" = 'DEFAULT'
                  AND (
                      mss."deletedAt" IS NULL
                      AND mss."isActive" = true
                  )
                )
                OR
                (
                  ms."type" = 'PRODUCT'
                  AND mss."isActive" = true
                )
          )
          LEFT JOIN masterschema."rtaAmcSplitConfigs" rasc
            ON mss."rtaAmcSplitConfigId" = rasc."id"
          WHERE
            mo."id" = ANY($1)
            AND sb."subBillerCode" = ANY($2)
            AND ms."id" = ANY($3)
            AND ms."hasSplitSettlement" = true;
        `;

      const amcCodeResult = await client.query(amcCodeQuery, [
        merchantIds,
        uniqueSubBillerCodes,
        settlementIds,
      ]);

      const amcCodeMapping: any = {};

      const upsertAmcEntry = (
        list: any[],
        code?: string | null,
        accountNo?: string | null,
        fundName?: string | null,
        impsBeneficiaryCode?: string | null
      ) => {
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
            impsBeneficiaryCode: impsBeneficiaryCode || null,
          });
        } else if (typeof existing === "object") {
          if (!existing.accountNo && accountNo) {
            existing.accountNo = accountNo;
          }
          if (!existing.fundName && fundName) {
            existing.fundName = fundName;
          }
          if (!existing.impsBeneficiaryCode && impsBeneficiaryCode) {
            existing.impsBeneficiaryCode = impsBeneficiaryCode;
          }
        }
      };

      amcCodeResult.rows.forEach((row: any) => {
        if (row.merchantCode && row.subBillerCode && row.hasSplitSettlement) {
          const key = `${row.merchantCode}-${row.subBillerCode}`;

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

          if (row.amcCode) {
            upsertAmcEntry(
              amcCodeMapping[key].amcCodes,
              row.amcCode,
              row.accountNo,
              row.fundName,
              row.impsBeneficiaryCode
            );
          }

          const matchingEntries = validEntries.filter(
            (entry: any) =>
              entry.merchantId === row.merchantCode &&
              entry.subBillerId === row.subBillerCode
          );

          matchingEntries.forEach((matchingEntry: any) => {
            matchingEntry.isAmcCodeExists = true;
            if (row.amcCode) {
              if (!Array.isArray(matchingEntry.amcCodes)) {
                matchingEntry.amcCodes = [];
              }
              upsertAmcEntry(
                matchingEntry.amcCodes,
                row.amcCode,
                row.accountNo,
                row.fundName,
                row.impsBeneficiaryCode
              );
            }
          });
        }
      });

      await this.applySidSkipAmcCheck(
        merchantIds,
        uniqueSubBillerCodes,
        amcCodeMapping
      );

      return {
        status: "success",
        amcCodeMapping,
        validEntries,
      };
    } catch (error: any) {
      console.error("Error in getAmcCodeMappingAndValidateAll:", error);
      return {
        status: "error",
        message: `Error fetching AMC code mapping: ${error.message}`,
        amcCodeMapping: {},
        validEntries: validEntries || [],
      };
    }
  }

  async getAmcCodeMappingAndValidateTxnLevel(
    merchantCodes: any[],
    subBillerCodes: any[],
    validEntries: any[],
    transactionAmcCodes: string[] = []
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
      const settlementIds = [
        ...new Set(
          validEntries
            .map((entry: any) => entry.settlementId)
            .filter(Boolean)
        ),
      ];
      if (settlementIds.length === 0) {
        return {
          status: "success",
          amcCodeMapping: {},
          validEntries,
        };
      }


      const uniqueTxnAmcCodes = [
        ...new Set(
          (transactionAmcCodes || [])
            .flatMap((code: string) => String(code || "").split(/[-,]/))
            .map((code: string) => code.toLowerCase().trim())
            .filter(Boolean)
        ),
      ];

      const splitFlagQuery = `
          SELECT DISTINCT
            mo."merchantCode",
            sb."subBillerCode",
            ms."hasSplitSettlement",
            ms."skipAmcCheck"
          FROM masterschema."merchantSettlements" ms
          JOIN masterschema."merchantOnboardings" mo
            ON ms."merchantId" = mo."id"
          JOIN masterschema."subBillers" sb
            ON ms."subBillerId" = sb."id"
          WHERE
            mo."id" = ANY($1)
            AND sb."subBillerCode" = ANY($2)
            AND ms."id" = ANY($3)
            AND ms."hasSplitSettlement" = true;
        `;

      const splitFlagResult = await client.query(splitFlagQuery, [
        merchantIds,
        uniqueSubBillerCodes,
        settlementIds,
      ]);

      const amcCodeMapping: any = {};
      const validEntryByKey = new Map<string, any[]>();
      validEntries.forEach((entry: any) => {
        const key = `${entry.merchantId}-${entry.subBillerId}`;
        if (!validEntryByKey.has(key)) validEntryByKey.set(key, []);
        validEntryByKey.get(key)!.push(entry);
      });

      splitFlagResult.rows.forEach((row: any) => {
        if (!row.merchantCode || !row.subBillerCode) return;
        const key = `${row.merchantCode}-${row.subBillerCode}`;
        if (!amcCodeMapping[key]) {
          amcCodeMapping[key] = {
            merchantId: row.merchantCode,
            subBillerId: row.subBillerCode,
            amcCodes: [],
            hasSplitSettlement: true,
            skipAmcCheck: !!row.skipAmcCheck,
          };
        } else if (row.skipAmcCheck) {
          amcCodeMapping[key].skipAmcCheck = true;
        }
        (validEntryByKey.get(key) || []).forEach((entry: any) => {
          entry.isAmcCodeExists = true;
          if (!Array.isArray(entry.amcCodes)) entry.amcCodes = [];
        });
      });

      await this.applySidSkipAmcCheck(
        merchantIds,
        uniqueSubBillerCodes,
        amcCodeMapping
      );

      if (uniqueTxnAmcCodes.length === 0 || Object.keys(amcCodeMapping).length === 0) {
        return {
          status: "success",
          amcCodeMapping,
          validEntries,
        };
      }

      const amcCodeQuery = `
          SELECT
            mo."merchantCode",
            sb."subBillerCode",
            rasc."amcCode",
            mss."accountNo",
            mss."impsBeneficiaryCode",
            rasc."fundName"
          FROM masterschema."merchantSplitSettlements" mss
          JOIN masterschema."merchantSettlements" ms
            ON ms."id" = mss."settlementId"
          JOIN masterschema."merchantOnboardings" mo
            ON ms."merchantId" = mo."id"
          JOIN masterschema."subBillers" sb
            ON ms."subBillerId" = sb."id"
          JOIN masterschema."rtaAmcSplitConfigs" rasc
            ON mss."rtaAmcSplitConfigId" = rasc."id"
          WHERE
            ms."id" = ANY($1)
            AND LOWER(TRIM(rasc."amcCode")) = ANY($2::text[])
            AND mss."isActive" = true
            AND (
              ms."type" = 'PRODUCT'
              OR mss."deletedAt" IS NULL
            );
        `;

      const amcCodeResult = await client.query(amcCodeQuery, [
        settlementIds,
        uniqueTxnAmcCodes,
      ]);

      const upsertAmcEntry = (
        list: any[],
        seen: Set<string>,
        code?: string | null,
        accountNo?: string | null,
        fundName?: string | null,
        impsBeneficiaryCode?: string | null
      ) => {
        if (!code) return;
        const normalized = code.toLowerCase().trim();
        if (seen.has(normalized)) return;
        seen.add(normalized);
        list.push({
          code,
          accountNo: accountNo || null,
          fundName: fundName || null,
          impsBeneficiaryCode: impsBeneficiaryCode || null,
        });
      };

      const seenByKey = new Map<string, Set<string>>();
      amcCodeResult.rows.forEach((row: any) => {
        if (!row.merchantCode || !row.subBillerCode || !row.amcCode) return;
        const key = `${row.merchantCode}-${row.subBillerCode}`;
        if (!amcCodeMapping[key]) return;
        if (!seenByKey.has(key)) seenByKey.set(key, new Set());
        upsertAmcEntry(
          amcCodeMapping[key].amcCodes,
          seenByKey.get(key)!,
          row.amcCode,
          row.accountNo,
          row.fundName,
          row.impsBeneficiaryCode
        );
        (validEntryByKey.get(key) || []).forEach((entry: any) => {
          if (!Array.isArray(entry.amcCodes)) entry.amcCodes = [];
          if (!entry._amcSeen) entry._amcSeen = new Set<string>();
          upsertAmcEntry(
            entry.amcCodes,
            entry._amcSeen,
            row.amcCode,
            row.accountNo,
            row.fundName,
            row.impsBeneficiaryCode
          );
        });
      });

      validEntries.forEach((entry: any) => {
        if (entry._amcSeen) delete entry._amcSeen;
      });

      return {
        status: "success",
        amcCodeMapping,
        validEntries,
      };
    } catch (error: any) {
      console.error("Error in getAmcCodeMappingAndValidateTxnLevel:", error);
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
