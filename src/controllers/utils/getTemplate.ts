import client from "../../database/pgDatabaseForMaster";

class Template {
  constructor() {}
  getTemplate = async (
    bankType: boolean,
    bankName: string,
    productName: string
  ) => {
    try {
      // Step 1: Retrieve necessary details
      const bankResult = bankType
        ? await client.query(
            `SELECT * FROM masterschema."acquirerOnboardings" WHERE "acquirerName" = $1`,
            [bankName]
          )
        : await client.query(
            `SELECT * FROM masterschema."escrowBanks" WHERE "bankName" = $1`,
            [bankName]
          );
   
      if (bankResult.rowCount === 0) {
        return {
          success: false,
          message:
            "The specified acquirer name does not exist in the acquirer onboarding records.",
        };
      }

      if (bankResult.rows[0].status !== 3) {
  

        return {
          success: false,
          message: `The specified acquirer status is ${
            bankResult.rows[0].status == "1"
              ? "Draft"
              : bankResult.rows[0].status == "2"
              ? "Waiting for Approval"
              : "Rejected "
          }`,
        };
      }
      const productResult = await client.query(
        `SELECT * FROM masterschema.products WHERE "productName" = $1 AND "productType" = 2` ,
        [productName]
      );

      let getBankId: any;
      if (!bankType) {
        getBankId = await client.query(
          `SELECT * FROM masterschema."acquirerOnboardings" WHERE "acquirerName" = $1 AND "status" = 3 , i"sActive" = true`,
          [bankName]
        );
      }
      if (getBankId?.rows.length < 0 && !bankType)
        return {
          success: false,
          message: "We can't get Bank details For Escrow Bank file .",
        };

      
        

      const templateResult = bankType
        ? await client.query(
            `SELECT * FROM masterschema.templates WHERE "productId" = $1 AND "acquirerId" = $2 AND "status" = 'Approved'`,
            [productResult.rows[0].id, bankResult.rows[0].id]
          )
        : await client.query(
            `SELECT * FROM masterschema.templates WHERE "productId" = $1 AND "bankId" = $2 AND "acquirerId" = $3 AND "status" = 'Approved'`,
            [
              productResult.rows[0].id,
              bankResult.rows[0].id,
              getBankId.rows[0].id,
            ]
          );

      // console.log(templateResult.rows[0],"templateResult...")

      if (templateResult.rows.length == 0)
        return {
          success: false,
          message: "Please Check The Template .",
        };


      const templateColumnResult = await client.query(
        `SELECT 
    tm."camspayColumnName", 
    ch."columnName", 
    ch."description"
FROM masterschema."templateColumns" tm
LEFT JOIN masterschema."camspayHeaders" ch 
    ON ch."columnName" = tm."camspayColumnName"  
WHERE "templateId" = $1;
`,
        [templateResult.rows[0].id]
      );

      const columnName = Array.isArray(templateColumnResult.rows)
        ? templateColumnResult.rows
        : [];

      if (columnName.length == 0)
        return {
          success: false,
          message: "There is no column name for Compare .",
        };

      // console.log(columnName, "columnName ..");

      return {
        success: true,
        message: "Successfully get The Column Name's .",
        columnName,
      };
    } catch (error: any) {
      console.log(error);
    }
  };
}

const template = new Template();

export default template;
