import client from "../../../database/pgDatabaseForMaster";
import errorLogs from "./errorStore";
import getTemplate from "../../utils/getTemplate";
import {
  getAcquirerCategorySid,
} from "../../../helpers/reconPricingCalculate";

class AcquirerCheck {
  constructor() { }

  private isNetSettlementMode(settlementModeId: unknown) {
    return Number(settlementModeId) === 2;
  }

  private shouldValidateAcquirerPricing(row: any) {
    return (
      this.isNetSettlementMode(row?.merchantSettlementModeId) ||
      this.isNetSettlementMode(row?.acquirerSettlementModeId)
    );
  }

  private getAcquirerPricingRequiredMessage(
    row: any,
    bankName: string,
    productName: string
  ) {
    const reasons: string[] = [];

    if (this.isNetSettlementMode(row?.merchantSettlementModeId)) {
      reasons.push("some merchant settlement configuration is NET");
    }

    if (this.isNetSettlementMode(row?.acquirerSettlementModeId)) {
      reasons.push("acquirer settlement configuration is NET");
    }

    const reasonText =
      reasons.length > 0
        ? ` because ${reasons.join(" and ")}`
        : "";

    return `Missing Pricing Details for Acquirer: ${bankName}, Product: ${productName}, Service: ${row.productName}${reasonText}, so acquirer pricing is required.`;
  }

  /** Same shape as merchant gross dummy pricing; category and subcategory use 0 when absent. */
  private buildDummyAcquirerFieldValuesJson(row: any): string {
    
    const serviceId = row.productId ?? row.productParentId;
    const productId = row.productParentId ?? row.productId ?? serviceId;
    const productName = row.productName ?? ""
    const serviceName = row.productName ?? ""
    const dummySlabKey = "TransactionFeeiscategorySlab0";
 
    const dummySubCategory = [
      {
        id: 0,
        gst: "0",
        flat: "0",
        type: "value",
        symbol: ">",
        operator: "greaterthan",
        surcharge: "no",
        percentage: "",
        greaterthan: "0",
        subCategoryId: 0,
      },
    ];
    const dummySlab = {
      id: 0,
      gst: "0",
      flat: "0",
      type: "value",
      symbol: ">",
      operator: "greaterthan",
      surcharge: "no",
      categoryId: 0,
      percentage: "",
      greaterthan: "0",
      isMandatory: true,
      subCategory: dummySubCategory,
      categorySlab: [] as any[],
    };
    return JSON.stringify({
      productId,
      serviceId,
      [dummySlabKey]: [dummySlab],
    });
  }

  public async getTheAcquirerPriceDetails(
    bankName: string,
    product_name: string
  ) {
    try {
      let query = this.acquirerQuery();
      const getAtomBank = [];
      let vendorBank = []
      let result: any;
      const { rows: checkIfAtom } = await client.query(
        `select *  FROM masterschema."vendors" where  "vendorName" = $1`,
        [bankName]
      );
      if (checkIfAtom.length > 0) {
        query = this.vendorQuery();

        const vendorId = checkIfAtom[0].id;

        result = await client.query(query, [vendorId, product_name]);


        vendorBank.push(...result.rows[0].vendorBank)
        let filterDuplicate = [
          ...result.rows.map((task: any, index: any) => task.acquirerid),
        ];
        filterDuplicate = filterDuplicate.filter(
          (task: any, i: number) => filterDuplicate.indexOf(task) == i
        );

        //  console.log('rows :',
        //   {
        //   length:result.rows.length,
        //   filterDuplicate,
        //   result:result.rows
        //  });
      } else result = await client.query(query, [bankName, product_name]);

      if (result.rows.length === 0) {
        const data = {
          message: `No data found for ${product_name} and ${bankName}`,
          bankName,
          productName: product_name,
        };
        await errorLogs.storeError(data);
        return {
          status: "error",
          message: `No data found for ${product_name} and ${bankName}`,
        };
      }

      const vendorIds = Array.from(
        new Set(
          result.rows
            .flatMap((row: any) =>
              String(row.vendorid ?? row.vendorId ?? "")
                .split(",")
                .map((id) => id.trim())
                .filter(Boolean)
            )
        )
      );

      if (
        vendorIds.length === 0
      ) {
        const data = {
          message: `Please add Vendor ID .`,
          bankName,
          productName: product_name,
        };
        await errorLogs.storeError(data);
        return {
          status: "error",
          message: `Please add Vendor ID .`,
        };
      }

      if (result.rows[0].acquirerapprovalstatus == "2") {
        const data = {
          message: `Acquirer Status : Waiting For Approval`,
          bankName,
          productName: product_name,
        };
        await errorLogs.storeError(data);
        return {
          status: "error",
          message: `Acquirer Status : Waiting For Approval .`,
        };
      }

      if (result.rows[0].acquirerapprovalstatus == " 4") {
        const data = {
          message: `Acquirer Status :  Rejected `,
          bankName,
          productName: product_name,
        };
        await errorLogs.storeError(data);
        return {
          status: "error",
          message: `Acquirer Status : Rejected .`,
        };
      }

      if (!result.rows[0].acquirerstatus) {
        const data = {
          // message: `Please Active the ${bankName} status . `,
          message: `Acquirer is InActive . `,
          bankName,
          productName: product_name,
        };
        await errorLogs.storeError(data);
        return {
          status: "error",
          message: `Acquirer is InActive .`,
        };
      }

      if (result.rows[0].templatesstatus == "") {
        const data = {
          message: `No Template Found for Acquirer And Product  . `,
          bankName,
          productName: product_name,
        };
        await errorLogs.storeError(data);
        return {
          status: "error",
          message: `No Template Found for Acquirer And Product  . `,
        };
      }

      if (result.rows[0].templatesstatus == "Waiting for Approval") {
        const data = {
          message: `The Template is ${result.rows[0].templatesstatus} `,
          bankName,
          productName: product_name,
        };
        await errorLogs.storeError(data);
        return {
          status: "error",
          message: `The Template is ${result.rows[0].templatesstatus} `,
        };
      }

      let getAcquirerPricingDetails: any[] = [];
      const existingKeys = new Set();

      const categoryId: number[] = [];
      const subCategoryId: number[] = [];
      const getAcqCatAndSubId: any = {};
      for (const row of result.rows) {
        try {
          const shouldValidatePricing =
            this.shouldValidateAcquirerPricing(row);

          const resolvedProductId = row.productId ?? row.productParentId;

          if (!row.fieldValues) {
            row._dummyAcquirerFieldValues =
              this.buildDummyAcquirerFieldValuesJson(row);
          }

          const acquirerPricingJson =
            row.fieldValues ?? row._dummyAcquirerFieldValues;

          if (row.isActive && acquirerPricingJson) {
            const { categoryIds, subCategoryIds }: any =
              await getAcquirerCategorySid([JSON.parse(acquirerPricingJson)]);

            const backName = row.vendorFlag
              ? row.atomRefId.split("{}")[1] ?? ""
              : "";

            const pricingKey = `${row.productName}-${backName}`;
            if (!getAcqCatAndSubId[pricingKey])
              getAcqCatAndSubId[pricingKey] = {
                categoryId: [],
                subCategoryId: [],
              };
            getAcqCatAndSubId[pricingKey].categoryId.push(...categoryIds);
            getAcqCatAndSubId[pricingKey].subCategoryId.push(...subCategoryIds);

            categoryId.push(...categoryIds);
            subCategoryId.push(...subCategoryIds);

            const key = row.vendorFlag
              ? `${row.acquirerId}-${resolvedProductId}-${row.atomRefId.split("{}")[1]
              }`
              : `${row.acquirerId}-${resolvedProductId}`;
            existingKeys.add(key);
            if (row.vendorFlag) getAtomBank.push(row.atomRefId.split("{}")[1]);
          }

          if (
            shouldValidatePricing &&
            !acquirerPricingJson &&
            product_name.toLocaleLowerCase() === "upi" &&
            row.isActive
          ) {
            const data = {
              message: this.getAcquirerPricingRequiredMessage(
                row,
                bankName ?? "",
                product_name ?? ""
              ),
              bankName: bankName ?? "",
              productName: product_name ?? "",
            };
            await errorLogs.storeError(data);
            return {
              status: "error",
              message: this.getAcquirerPricingRequiredMessage(
                row,
                bankName ?? "",
                product_name ?? ""
              ),
            };
          }
        } catch (error: any) {
          console.log(error);

          const data = {
            message: `JSON Parsing Error: ${error.message}`,
            productName: product_name,
          };
          await errorLogs.storeError(data);

          return { status: "error", message: "Invalid pricing data format" };
        }
      }

      let productId = [];

      for (const row of result.rows) {
        try {
          const resolvedProductId = row.productId ?? row.productParentId;
          const key = row.vendorFlag
            ? `${row.acquirerId}-${resolvedProductId}-${row.atomRefId.split("{}")[1]
            }`
            : `${row.acquirerId}-${resolvedProductId}`;

          if (!existingKeys.has(key)) continue;

          const acquirerPricingJson =
            row.fieldValues ?? row._dummyAcquirerFieldValues;
          if (!acquirerPricingJson) continue;

          let getObject = JSON.parse(acquirerPricingJson);
          getObject.productName = row.productName;
          getObject.serviceName = row.productName;
          getObject.atomBankName = row.vendorFlag
            ? row.atomRefId.split("{}")[1].toLocaleLowerCase()
            : "";


          if (existingKeys.has(key)) {
            productId.push(resolvedProductId);
            getAcquirerPricingDetails.push(getObject);
          }
        } catch (error: any) {
          console.log(error);

          const data = {
            message: `JSON Parsing Error: ${error.message}`,
            productName: product_name,
          };
          await errorLogs.storeError(data);

          return { status: "error", message: "Invalid pricing data format" };
        }
      }

      const getTemplateResult = await getTemplate.getTemplate(
        true,
        bankName,
        product_name
      );

      if (!getTemplateResult?.success) {
        const data = {
          message: getTemplateResult?.message,
          bankName,
          productName: product_name,
        };
        await errorLogs.storeError(data);
        return {
          status: "error",
          message: getTemplateResult?.message,
        };
      }

      if (productId.length == 0) {
        productId = [result.rows[0].productParentId];
      }

      return {
        status: "success",
        message: "complete",
        categoryId,
        subCategoryId,
        getAcquirerPricingDetails,
        template: {
          status: result.rows[0].status == "Approved",
          reconType: result.rows[0].reconTypeName == "2",
        },
        getAcqCatAndSubId,
        acquirerId: result.rows[0].acquirerId,
        vendorId: vendorIds.join(","),
        productId,
        settlementType: result.rows[0].settlementMode,
        templatesId: result.rows[0].templatesId,
        columnName: getTemplateResult.columnName,
        getAtomBank,
        vendorBank
      };
    } catch (error: any) {
      console.log(error);

      const data = {
        message: error.message,
        bankName: bankName ?? "",
        product_name: product_name ?? "",
      };
      await errorLogs.storeError(data);

      return {
        status: "error",
        message: "An unexpected error occurred. Please try again.",
      };
    }
  }

//   pricing_parent AS (
//     SELECT 
//         app.*,
//         p."productName"
//     FROM masterschema."acquirerProductPricings" app

//     JOIN masterschema."products" p
//         ON p."id" = app."productParentId"

//     JOIN acquirer a
//         ON app."acquirerId" = a.acquirerId

//     JOIN product pr
//         ON app."productParentId" = pr.productId
// ),
  acquirerQuery = () => {
     return `
     WITH acquirer AS (
    SELECT 
        id AS acquirerId, 
        "vendorFlag",
        status AS acquirerApprovalStatus,
        "acquirerName", 
        "settlementTypeId",
        "isActive" AS acquirerStatus
    FROM masterschema."acquirerOnboardings"
    WHERE "acquirerName" = $1
),

product AS (
    SELECT 
        id AS productId,
        "productName",
        "productType",
        id AS "productParentId"
    FROM masterschema."products"
    WHERE "productName" = $2
      AND "productType" = 2
),
product_check AS (
    SELECT 
        id AS productId,
        "productName",
        "productType",
        id AS "productParentId"
    FROM masterschema."products"
    WHERE "productName" = $2
      AND "productType" = 2
),

pricing AS (
    SELECT 
        app.*,
        p."productName"
    FROM masterschema."acquirerProductPricings" app
    JOIN masterschema."products" p
        ON p."id" = app."productId"
    JOIN acquirer a
        ON app."acquirerId" = a.acquirerId
    JOIN product pr
        ON app."productParentId" = pr.productId
),

child_pricing AS (
    SELECT 
        app.*,
        p."productName"
    FROM masterschema."acquirerProductPricings" app
    JOIN masterschema."products" p
        ON p."id" = app."productId"
    JOIN acquirer a
        ON app."acquirerId" = a.acquirerId
    JOIN product pr
        ON app."productId" = pr.productId
),

merchant_pricing AS (
    SELECT 
        mpp."merchantSettlementModeId",
        mpp."acquirerSettlementModeId",
        mpp."productId" as "parentProductId",
        mpp."acquirerId" as "parentAcquirerId"
    FROM masterschema."merchantProductPricings" mpp

    JOIN acquirer a
        ON mpp."acquirerId" = a.acquirerId

    JOIN product p
        ON mpp."productId" = p.productId

    WHERE (
        mpp."merchantSettlementModeId" = 2
        OR mpp."acquirerSettlementModeId" = 2
    )
    LIMIT 1
),

templates AS (
    SELECT t.*
    FROM masterschema."templates" t

    JOIN acquirer a
        ON t."acquirerId" = a.acquirerId

    JOIN product p
        ON t."productId" = p.productId

    WHERE t."type" = 'normal'
),

productAcquirer AS (
    SELECT pa.*
    FROM masterschema."productAcquirers" pa

    JOIN acquirer a
        ON pa."acquirerId" = a.acquirerId

    JOIN product p
        ON pa."productId" = p.productId
)

SELECT 
    product."productType",
    
    acquirer.acquirerApprovalStatus,
    acquirer."acquirerName",
    acquirer.acquirerStatus,
    acquirer."vendorFlag",

    productAcquirer."vendorId",

    pricing.*,

    COALESCE(pricing."productId", product.productId) AS "productId",

    COALESCE(
        pricing."productParentId",
        product."productParentId"
    ) AS "productParentId",

    COALESCE(
        pricing."acquirerId",
        acquirer.acquirerId
    ) AS "acquirerId", 

    COALESCE(
        pricing."isActive",
        child_pricing."isActive"
    ) AS "isActive", 

    merchant_pricing."merchantSettlementModeId",
    merchant_pricing."acquirerSettlementModeId",


    -- product 
  COALESCE(
        product."productName",
        product_check."productName"
    ) AS "productName", 

    COALESCE(templates.status, '') AS status,

    COALESCE(
        templates.status,
        ''
    ) AS "templatesStatus",

    templates.id AS "templatesId",

    COALESCE(
        templates."reconTypeName",
        ''
    ) AS "reconTypeName"

FROM acquirer

JOIN product
    ON 1 = 1

LEFT JOIN pricing
    ON 1 = 1

LEFT JOIN child_pricing 
    ON 1 = 1

LEFT JOIN merchant_pricing
    ON 1 = 1

LEFT JOIN templates
    ON 1 = 1

LEFT JOIN product_check
    ON 1 = 1
    
LEFT JOIN productAcquirer
    ON 1 = 1;

     `
  };

  vendorQuery = () => {
    return `
    WITH acquirer AS (
      SELECT 
        id AS acquirerId, 
        "vendorFlag",
        status AS acquirerApprovalStatus,
        "acquirerName", 
        "settlementTypeId",
        "isActive" AS acquirerStatus
      FROM masterschema."acquirerOnboardings"
      WHERE "vendorId" = $1 
    ),
    product AS (
      SELECT 
        id AS productId,
        "productName",
        "productType",
        id AS "productParentId"
      FROM masterschema."products"
      WHERE "productName" = $2 AND "productType" = 2
    ),
      vendor AS (
      SELECT 
        "acquirersData" AS "vendorBank"
      FROM masterschema."vendors"
      WHERE "id" = $1 
    ),
    pricing AS (
      SELECT app.*, p."productName"
      FROM masterschema."acquirerProductPricings" app
      LEFT JOIN masterschema."products" p ON p."id" = app."productId"
      JOIN acquirer a ON app."acquirerId" = a.acquirerId
      JOIN product pr ON app."productParentId" = pr.productId
    ),
    merchant_pricing AS (
      SELECT
        mpp."merchantSettlementModeId",
        mpp."acquirerSettlementModeId"
      FROM masterschema."merchantProductPricings" mpp
      JOIN acquirer a ON mpp."acquirerId" = a.acquirerId
      JOIN product p ON mpp."productId" = p.productId
      WHERE (
        mpp."merchantSettlementModeId" = 2
        OR mpp."acquirerSettlementModeId" = 2
      )
      LIMIT 1
    ),
    templates AS (
      SELECT t.*
      FROM masterschema."templates" t
      JOIN acquirer a ON t."acquirerId" = a.acquirerId
      JOIN product p ON t."productId" = p.productId
      WHERE t."type" = 'normal'
    ),
    productAcquirer AS (
      SELECT pa.*
      FROM masterschema."productAcquirers" pa
      JOIN acquirer a ON pa."acquirerId" = a.acquirerId
      JOIN product p ON pa."productId" = p.productId
    )
    SELECT 
      product."productType",
      acquirer.acquirerApprovalStatus, 
      acquirer."acquirerName",
      acquirer.acquirerStatus,
      acquirer."vendorFlag",
      productAcquirer."vendorId",  -- ✅ Now it is valid
      vendor."vendorBank",
      pricing.*,
      COALESCE(pricing."productId", product.productId) AS "productId",
      COALESCE(pricing."productParentId", product."productParentId") AS "productParentId",
      COALESCE(pricing."acquirerId", acquirer.acquirerId) AS "acquirerId",
      merchant_pricing."merchantSettlementModeId",
      merchant_pricing."acquirerSettlementModeId",
      COALESCE(templates.status, '') AS status,
      COALESCE(templates.status, '') AS templatesStatus,
      templates.id AS "templatesId",
      COALESCE(templates."reconTypeName", '') AS reconTypeName
    FROM acquirer
    JOIN product ON 1=1
    LEFT JOIN pricing ON 1=1
    LEFT JOIN merchant_pricing ON 1=1
    LEFT JOIN templates ON 1=1
    LEFT JOIN productAcquirer ON 1=1  -- ✅ Added 
    LEFT JOIN vendor ON 1=1; 
    `;
  };

  checkAcquirerTaskUpdating = (newTask: any[], oldTask: any[]) => {
    try {
      const isEqual = require("lodash.isequal"); // npm install lodash.isequal

      let checkIsFalse = true;

      for (let i = 0; i < newTask.length; i++) {
        const element = newTask[i];

        oldTask.forEach((item, index) => {
          if (
            item.productId !== element.productId ||
            item.serviceId !== element.serviceId ||
            item.productName !== element.productName ||
            item.serviceName !== element.serviceName ||
            item.atomBankName !== element.atomBankName
          )
            return;

          const isSame = isEqual(element, item);
          if (!isSame) {
            // Log exact mismatched fields
            // const diffKeys = Object.keys(element).filter(
            //   (key) => !isEqual(element[key], item[key])
            // );
            // diffKeys.forEach((key) => {
            //   console.log(`🔍 Field mismatch: '${key}'`);
            //   console.log(
            //     `   👉 newTask[${i}][${key}]:`,
            //     JSON.stringify(element[key], null, 2)
            //   );
            //   console.log(
            //     `   👉 oldTask[${index}][${key}]:`,
            //     JSON.stringify(item[key], null, 2)
            //   );
            // });

            // console.log(`❌ Mismatch found in oldTask[${index}]`);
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
            oneItem.productId == anotherItem.productId &&
            oneItem.serviceId == anotherItem.serviceId &&
            oneItem.productName == anotherItem.productName &&
            oneItem.serviceName == anotherItem.serviceName &&
            oneItem.atomBankName == anotherItem.atomBankName
        );

        if (!exists) {
          console.log(
            `➕ Adding missing item: merchantId=${anotherItem.merchantId}, subBillerId=${anotherItem.subBillerId}`
          );
          mergedData.push(anotherItem);
        }
      });

      // ✅ `mergedData` is your final result with all matched and unmatched data
      console.log(`\nFinal merged data count: ${mergedData.length}`);
      return { checkIsFalse, mergedData };
    } catch (error) {
      throw error;
    }
  };
}

const acquirerCheck = new AcquirerCheck();

export default acquirerCheck;
