import client from "../../database/pgDatabaseForMaster";
import errorLogs from "./errorStore";
import getTemplate from "./getTemplate";
import {
  getAcquirerCategorySid,
  getAcquirerCategorySidSlab,
} from "../../helpers/reconPricingCalculate";
class AcquirerCheck {
  constructor() { }
  public async getTheAcquirerPriceDetails(
    bankName: string,
    product_name: string
  ) {
    try {
      let query = this.acquirerQuery();
      const getAtomBank = [];
      let vendorBank = [];
      let result: any;
      const { rows: checkIfAtom } = await client.query(
        `select *  FROM masterschema."vendors" where  "vendorName" = $1`,
        [bankName]
      );
      if (checkIfAtom.length > 0) {
        query = this.vendorQuery();

        const vendorId = checkIfAtom[0].id;

        result = await client.query(query, [vendorId, product_name]);


        vendorBank.push(...(result.rows[0]?.vendorBank ?? []));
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
      let checkAneOneTrue = false;

      const categoryId: number[] = [];
      const subCategoryId: number[] = [];
      let checkMissingCount = 0;
      const getAcqCatAndSubId: any = {};

      // { network: [variant, ...] } in lower case
      const inactiveAcquirerVariants: Record<string, string[]> = {};
      const pricingMissingAcquirerVariants: Record<string, string[]> = {};

      const addVariant = (target: Record<string, string[]>, row: any) => {
        const network = String(row.productName || "").trim().toLowerCase();
        const variant = String(row.cardVariantName).trim().toLowerCase();

        target[network] ??= [];
        if (!target[network].includes(variant)) target[network].push(variant);
      };

      for (const row of result.rows) {
        try {
          // disabled variant: record it, nothing else to validate
          if (!row.isActive && row.cardVariantId && row.cardVariantName) {
            addVariant(inactiveAcquirerVariants, row);
            continue;
          }

          // enabled variant without pricing: record it, no pricing object
          if (
            row.isActive &&
            !row.fieldValues &&
            row.cardVariantId &&
            row.cardVariantName
          ) {
            addVariant(pricingMissingAcquirerVariants, row);
            continue;
          }
          if (row.fieldValues && row.isActive) {
            const { categoryIds, subCategoryIds }: any =
              await getAcquirerCategorySid([JSON.parse(row.fieldValues)]);

          const backName = row.vendorFlag ? row.atomRefId.split("{}")[1] ?? "" : "" 

          const serviceName =
                row.cardVariantId && row.cardVariantName
                  ? row.cardVariantName
                  : row.productName;

          const pricingKey = `${serviceName}-${backName}`;
              if(!getAcqCatAndSubId[pricingKey])
               getAcqCatAndSubId[pricingKey] = {
                categoryId: [],
                subCategoryId: []
              }
              getAcqCatAndSubId[pricingKey].categoryId.push(...categoryIds)
              getAcqCatAndSubId[pricingKey].subCategoryId.push(...subCategoryIds)

            categoryId.push(...categoryIds);
            subCategoryId.push(...subCategoryIds);

            const key = row.vendorFlag
              ? `${row.acquirerId}-${row.productId}-${row.atomRefId.split("{}")[1]
              }`
              : row.cardVariantId ? `${row.acquirerId}-${row.cardVariantId}` : `${row.acquirerId}-${row.productId}`;

            existingKeys.add(key);
            if (row.vendorFlag) getAtomBank.push(row.atomRefId.split("{}")[1]);
          }

          if (
            !row.fieldValues ||
            (!row.fieldValues == null &&
              product_name.toLocaleLowerCase() !== "upi" &&
              row.isActive)
          ) {


            let checkIfAtom = bankName
            if (row.atomRefId && row.atomRefId.includes("{}")) {
              const [part1, part2] = row.atomRefId.split("{}");
              checkIfAtom = `${part1}-${part2}`;
            }

            // need to add uat
            const data = {
              message: `Missing Pricing Details for Acquirer: ${checkIfAtom ?? ""
                }, Product: ${product_name ?? ""}, Service: ${row.productName ?? ""
                }`,
              bankName: checkIfAtom ?? "",
              productName: product_name ?? "",
            };

            await errorLogs.storeError(data);
            checkMissingCount++;
            if (checkMissingCount == result.rows.length)
              return {
                status: "error",
                message: `Missing Pricing Details for acquirer: ${row.productName}`,
              };
          }

          if (row.fieldValues || (!row.fieldValues !== null && row.isActive)) {
            checkAneOneTrue = true;
          }
          if (
            !checkAneOneTrue &&
            product_name.toLocaleLowerCase() == "upi" &&
            row.isActive
          ) {
            const data = {
              message: `Missing Pricing Details for acquirer: ${bankName ?? ""
                }, product: ${product_name ?? ""}, Service: ${row.productName ?? ""
                }`,
              bankName: bankName ?? "",
              productName: product_name ?? "",
            };
            await errorLogs.storeError(data);
            checkMissingCount++;
            if (checkMissingCount == result.rows.length)
              return {
                status: "error",
                message: `Missing Pricing Details for acquirer: ${row.productName}`,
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

      const productId = [];

      for (const row of result.rows) {
        try {
          const key = row.vendorFlag
            ? `${row.acquirerId}-${row.productId}-${row.atomRefId.split("{}")[1]
            }`
            : row.cardVariantId ? `${row.acquirerId}-${row.cardVariantId}` : `${row.acquirerId}-${row.productId}`;

          if (!existingKeys.has(key)) continue;

          let getObject = JSON.parse(row.fieldValues);
          if(row.cardVariantId !== null && row.cardVariantName !== null && row.isActive){
            getObject.productName = row.cardVariantName;
            getObject.serviceName = row.cardVariantName;
            getObject.parentService = row.productName;
          }else{
            getObject.productName = row.productName;
            getObject.serviceName = row.productName;
            getObject.parentService = null;
          }
          getObject.atomBankName = row.vendorFlag
            ? row.atomRefId.split("{}")[1].toLocaleLowerCase()
            : "";
          getObject.cardVariantId = row.cardVariantId || null;
          getObject.cardVariantName = row.cardVariantName || null;


          if (existingKeys.has(key)) {
            productId.push(row.productId);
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



      return {
        status: "success",
        message: "complete",
        categoryId,
        subCategoryId,
        getAcquirerPricingDetails,
        template: {
          status: result.rows[0].status == "Approved",
          reconType: result.rows[0].recontypename == "2",
        },
        getAcqCatAndSubId,
        acquirerId: result.rows[0].acquirerId,
        vendorId: vendorIds.join(","),
        productId,
        settlementType: result.rows[0].settlementMode,
        templatesId: result.rows[0].templatesId,
        columnName: getTemplateResult.columnName,
        getAtomBank,
        vendorBank,
        inactiveAcquirerVariants,
        pricingMissingAcquirerVariants,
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
        id AS "testingId"
      FROM masterschema."products"
      WHERE "productName" = $2 AND "productType" = 2
    ),
    pricing AS (
      SELECT app.*, p."productName", cv."productName" AS "cardVariantName"
      FROM masterschema."acquirerProductPricings" app
      JOIN masterschema."products" p ON p."id" = app."productId"
      LEFT JOIN masterschema."products" cv ON cv."id" = app."cardVariantId"
      JOIN acquirer a ON app."acquirerId" = a.acquirerId
      JOIN product pr ON app."productParentId" = pr.productId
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
      product."testingId",
      acquirer.acquirerId,
      acquirer.acquirerApprovalStatus, 
      acquirer."acquirerName",
      acquirer.acquirerStatus,
      acquirer."vendorFlag",
      productAcquirer."vendorId",  -- ✅ Now it is valid
      pricing."cardVariantId",
      pricing."cardVariantName",
      pricing.*,
      COALESCE(templates.status, '') AS status,
      COALESCE(templates.status, '') AS templatesStatus,
      templates.id AS "templatesId",
      COALESCE(templates."reconTypeName", '') AS reconTypeName
    FROM acquirer
    JOIN product ON 1=1
    LEFT JOIN pricing ON 1=1
    LEFT JOIN templates ON 1=1
    LEFT JOIN productAcquirer ON 1=1;  -- ✅ Added 
    `;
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
        id AS "testingId"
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
      SELECT app.*, p."productName", cv."productName" AS "cardVariantName"
      FROM masterschema."acquirerProductPricings" app
      LEFT JOIN masterschema."products" p ON p."id" = app."productId"
      LEFT JOIN masterschema."products" cv ON cv."id" = app."cardVariantId"
      JOIN acquirer a ON app."acquirerId" = a.acquirerId
      JOIN product pr ON app."productParentId" = pr.productId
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
      product."testingId",
      acquirer.acquirerId,
      acquirer.acquirerApprovalStatus, 
      acquirer."acquirerName",
      acquirer.acquirerStatus,
      acquirer."vendorFlag",
      productAcquirer."vendorId",  -- ✅ Now it is valid
      pricing."cardVariantId",
      pricing."cardVariantName",
      vendor."vendorBank",
      pricing.*,
      COALESCE(templates.status, '') AS status,
      COALESCE(templates.status, '') AS templatesStatus,
      templates.id AS "templatesId",
      COALESCE(templates."reconTypeName", '') AS reconTypeName
    FROM acquirer
    JOIN product ON 1=1
    LEFT JOIN pricing ON 1=1
    LEFT JOIN templates ON 1=1
    LEFT JOIN productAcquirer ON 1=1  -- ✅ Added 
    LEFT JOIN vendor ON 1=1; 
    `;
  };

  checkAcquirerTaskUpdating = (newTask: any[], oldTask: any[]) => {
    try {
      const isEqual = require("lodash.isequal"); // npm install lodash.isequal
      newTask = newTask.filter((x: any) => !x.variantInactive && !x.pricingMissing);
      oldTask = oldTask.filter((x: any) => !x.variantInactive && !x.pricingMissing);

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
