
function calculateSuccessFeeSlab(amount: number, pricingData: any[], type: string) {
  for (const slab of pricingData) {
    const isSubCategoryUsed = Array.isArray(slab.subCategory) && slab.subCategory.length > 0;
    const subCategorySurcharge = slab.subCategory?.[0]?.surcharge === 'yes';
    const slabSurcharge = slab?.surcharge?.toString().toLowerCase() === 'yes';
    const surcharge = isSubCategoryUsed ? subCategorySurcharge : slabSurcharge;

    // ✅ Step 0: Check top-level slab
    if (slab.type === type && !isSubCategoryUsed) {
      const match = checkSuccessRule(
        amount,
        slab.operator,
        parseFloat(slab.rangeFrom || '0'),
        parseFloat(slab.rangeTo || '0'),
        parseFloat(slab.greaterthan || slab.lessthan || '0'),
        slab.symbol
      );

      if (match) {
        const flatFee = slab.flat && slab.flat !== ""
          ? parseFloat(slab.flat)
          : (amount * parseFloat(slab.percentage || '0')) / 100;

        const gstRate = parseFloat(slab.gst || '0') || 0;
        const gst = (flatFee * gstRate) / 100;
        const totalAmount = flatFee + gst;

        return {
          flatFee,
          gst,
          totalAmount,
          surcharge
        };
      }
    }

    // ✅ Step 1: Process subCategory or categorySlab
    const slabList = isSubCategoryUsed ? slab.subCategory : (slab.categorySlab || []);

    for (const item of slabList) {
      // ✅ Step 1a: subcategorySlab check
      if (Array.isArray(item.subcategorySlab) && item.subcategorySlab.length > 0) {
        for (const nested of item.subcategorySlab) {
          if (nested.type !== type) continue;

          const match = checkSuccessRule(
            amount,
            nested.operator,
            parseFloat(nested.rangeFrom || '0'),
            parseFloat(nested.rangeTo || '0'),
            parseFloat(nested.greaterthan || nested.lessthan || '0'),
            nested.symbol
          );

          if (!match) continue;

          const flatFee = nested.flat && nested.flat !== ""
            ? parseFloat(nested.flat)
            : (amount * parseFloat(nested.percentage || '0')) / 100;

          // Only use GST if explicitly defined in subcategorySlab, don't inherit from parent
          const gstRate = nested.gst && nested.gst !== "" 
            ? parseFloat(nested.gst) 
            : 0;
          const gst = (flatFee * gstRate) / 100;
          const totalAmount = flatFee + gst;

          return {
            flatFee,
            gst,
            totalAmount,
            surcharge
          };
        }
      }

      // ✅ Step 1b: check current item itself
      if (item.type !== type) continue;

      const match = checkSuccessRule(
        amount,
        item.operator,
        parseFloat(item.rangeFrom || '0'),
        parseFloat(item.rangeTo || '0'),
        parseFloat(item.greaterthan || item.lessthan || '0'),
        item.symbol
      );

      if (!match) continue;

      const flatFee = item.flat && item.flat !== ""
        ? parseFloat(item.flat)
        : (amount * parseFloat(item.percentage || '0')) / 100;

      const gstRate = parseFloat(item.gst || slab.gst || '0') || 0;
      const gst = (flatFee * gstRate) / 100;
      const totalAmount = flatFee + gst;

      return {
        flatFee,
        gst,
        totalAmount,
        surcharge
      };
    }
  }

  // ❌ No matches
  return {
    flatFee: 0,
    gst: 0,
    totalAmount: 0,
    surcharge: false
  };
}

function calculateSuccessFeeSlabVolume(count: number, amount: any, pricingData: any, type: any,) {
  for (const slab of pricingData) {
    const isSubCategoryUsed = Array.isArray(slab.subCategory) && slab.subCategory.length > 0;
    const subCategorySurcharge = slab.subCategory?.[0]?.surcharge === 'yes';
    const slabSurcharge = slab?.surcharge?.toString().toLowerCase() === 'yes';
    const surcharge = isSubCategoryUsed ? subCategorySurcharge : slabSurcharge;

    // ✅ Step 0: Check top-level slab
    if (slab.type === type && !isSubCategoryUsed) {
      const matchValue = parseFloat(slab.greaterthan || slab.lessthan || '0');
      const match = checkSuccessRuleVolume(
        count,
        slab.operator,
        parseFloat(slab.rangeFrom || '0'),
        parseFloat(slab.rangeTo || '0'),
        matchValue,
        slab.symbol
      );

      if (match) {
        const flatFee = slab.flat && slab.flat !== ""
          ? parseFloat(slab.flat)
          : (amount * parseFloat(slab.percentage || '0')) / 100;

        const gstRate = parseFloat(slab.gst || '0') || 0;
        const gst = (flatFee * gstRate) / 100;
        const totalAmount = flatFee + gst;

        return {
          flatFee,
          gst,
          totalAmount,
          surcharge,
          isPercentage: slab.flat && slab.flat !== "" ? false : true
        };
      }
    }

    // ✅ Step 1: Process subCategory or categorySlab
    const slabList = isSubCategoryUsed ? slab.subCategory : (slab.categorySlab || []);

    for (const item of slabList) {
      // ✅ Step 1a: subcategorySlab check
      if (Array.isArray(item.subcategorySlab) && item.subcategorySlab.length > 0) {
        for (const nested of item.subcategorySlab) {
          if (nested.type !== type) continue;

          const match = checkSuccessRuleVolume(
            count,
            nested.operator,
            parseFloat(nested.rangeFrom || '0'),
            parseFloat(nested.rangeTo || '0'),
            parseFloat(nested.greaterthan || nested.lessthan || '0'),
            nested.symbol
          );

          if (!match) continue;

          const flatFee = nested.flat && nested.flat !== ""
            ? parseFloat(nested.flat)
            : (amount * parseFloat(nested.percentage || '0')) / 100;

          // Only use GST if explicitly defined in subcategorySlab, don't inherit from parent
          const gstRate = nested.gst && nested.gst !== "" 
            ? parseFloat(nested.gst) 
            : 0;
          const gst = (flatFee * gstRate) / 100;
          const totalAmount = flatFee + gst;

          return {
            flatFee,
            gst,
            totalAmount,
            surcharge,
            isPercentage: nested.flat && nested.flat !== "" ? false : true
          };
        }
      }

      // ✅ Step 1b: check current item itself
      if (item.type !== type) {
        continue;
      }

      const matchValue = parseFloat(item.greaterthan || item.lessthan || '0');
      let match = checkSuccessRuleVolume(
        count,
        item.operator,
        parseFloat(item.rangeFrom || '0'),
        parseFloat(item.rangeTo || '0'),
        matchValue,
        item.symbol
      );
      
      // ✅ FIX: Handle boundary case for categorySlab - if main slab lessthan didn't match
      // and we're checking greaterthan, and count equals boundary, treat as match
      // This handles: main slab "< 10" (doesn't match count=10) → categorySlab "> 10" should match count=10
      if (!match && item.operator === "greaterthan" && item.symbol === ">" && count === matchValue) {
        match = true;
      }

      if (!match) continue;

      const flatFee = item.flat && item.flat !== ""
        ? parseFloat(item.flat)
        : (amount * parseFloat(item.percentage || '0')) / 100;

      const gstRate = parseFloat(item.gst || slab.gst || '0') || 0;
      const gst = (flatFee * gstRate) / 100;
      const totalAmount = flatFee + gst;

      return {
        flatFee,
        gst,
        totalAmount,
        surcharge,
        isPercentage: item.flat && item.flat !== "" ? false : true
      };
    }
  }

  // If no matches found
  return { flatFee: 0, gst: 0, totalAmount: 0, surcharge: false, isPercentage: false };
}

function checkSuccessRule(
  amount: number,
  operator: string,
  rangeFrom: number,
  rangeTo: number,
  value: number,
  symbol: string
): boolean {

  switch (operator) {
    case "greaterthan":
      return symbol === ">=" ? amount >= value : amount > value;

    case "lessthan":
      return symbol === "<=" ? amount <= value : amount < value;

    case "range":
      return amount >= rangeFrom && amount <= rangeTo;

    default:
      return false;
  }
}

function checkSuccessRuleVolume(
  count: any,
  operator: string,
  rangeFrom: any,
  rangeTo: any,
  value: any,
  symbol: string
) {
  const parsedValue = parseFloat(value || 0);

  // switch (operator) {
  //   case "greaterthan":
  //     if (symbol === ">") return count > parsedValue;
  //     if (symbol === ">=") return count >= parsedValue;
  //     return false;

  //   case "lessthan":
  //     if (symbol === "<") return count < parsedValue;
  //     if (symbol === "<=") return count <= parsedValue;
  //     return false;

  //   case "range":
  //     return (
  //       count >= parseFloat(rangeFrom || 0) &&
  //       count <= parseFloat(rangeTo || Infinity)
  //     ) ;

  //   default:
  //     return false;
  // }


  let result = false;
  switch (operator) {
    case "greaterthan":
      if (symbol === ">") result = count > parsedValue;
      break;

    case "greaterthanEqual":
      if (symbol === ">=") result = count >= parsedValue;
      break;

    case "lessthan":
      if (symbol === "<") result = count < parsedValue;
      break;

    case "lessthanEqual":
      if (symbol === "<=") result = count <= parsedValue;
      break;

    case "range":
      result = (
        count >= parseFloat(rangeFrom || 0) &&
        count <= parseFloat(rangeTo || Infinity)
      );
      break;

    default:
      result = false;
  }
  
  return result;
}

function calculateSuccessFeeStatus(
  amount: number,
  pricingData: any[],
  type: string,
  status: string
) {
  for (const slab of pricingData) {
    const mainSlab = status === "success" ? slab.success : slab.failed;

    const isSubCategoryUsed = Array.isArray(slab.subCategory) && slab.subCategory.length > 0;
    const subCategorySurcharge = slab.subCategory?.[0]?.surcharge === 'yes';
    const slabSurcharge = slab?.surcharge?.toString().toLowerCase() === 'yes';
    const surcharge = isSubCategoryUsed ? subCategorySurcharge : slabSurcharge;

    // ✅ Step 0: Top-level match
    if (mainSlab && mainSlab.type === type && !isSubCategoryUsed) {
      const value = parseFloat(mainSlab.greaterthan ?? mainSlab.lessthan ?? "0");
      const symbol = mainSlab.symbol || (mainSlab.lessthan ? "<" : ">");
      const operator = mainSlab.operator;

      const match = checkSuccessRule(
        amount,
        operator,
        parseFloat(mainSlab.rangeFrom || '0'),
        parseFloat(mainSlab.rangeTo || '0'),
        value,
        symbol
      );

      if (match) {
        const flatFee = mainSlab.flat !== ""
          ? parseFloat(mainSlab.flat)
          : (amount * parseFloat(mainSlab.percentage || '0')) / 100;

        const gstRate = parseFloat(mainSlab.gst || '0') || 0;
        const gst = (flatFee * gstRate) / 100;
        const totalAmount = flatFee + gst;

        return {
          flatFee,
          gst,
          totalAmount,
          surcharge
        };
      }
    }

    // ✅ Step 1: Fallback to subCategory or categorySlab
    const fallbackSlabs = isSubCategoryUsed ? slab.subCategory : (slab.categorySlab || []);

    for (const item of fallbackSlabs) {
      const subSlab = status === "success" ? item.success : item.failed;
      if (!subSlab || subSlab.type !== type) continue;

      const value = parseFloat(subSlab.greaterthan ?? subSlab.lessthan ?? "0");
      const symbol = subSlab.symbol || (subSlab.lessthan ? "<" : ">");
      const operator = subSlab.operator;

      const match = checkSuccessRule(
        amount,
        operator,
        parseFloat(subSlab.rangeFrom || '0'),
        parseFloat(subSlab.rangeTo || '0'),
        value,
        symbol
      );

      if (match) {
        const flatFee = subSlab.flat !== ""
          ? parseFloat(subSlab.flat)
          : (amount * parseFloat(subSlab.percentage || '0')) / 100;

        const gstRate = parseFloat(subSlab.gst || '0') || 0;
        const gst = (flatFee * gstRate) / 100;
        const totalAmount = flatFee + gst;

        return {
          flatFee,
          gst,
          totalAmount,
          surcharge
        };
      }
    }
  }

  return {
    flatFee: 0,
    gst: 0,
    totalAmount: 0,
    surcharge: false
  };
}

function calculateSuccessFeeStatusVolume(count: number, amount: any, pricingData: any, type: any, status: any) {

  for (const slab of pricingData) {
    const mainSlab = status === "success" ? slab.success : slab.failed;

    const isSubCategoryUsed = Array.isArray(slab.subCategory) && slab.subCategory.length > 0;
    const subCategorySurcharge = slab.subCategory?.[0]?.surcharge === 'yes';
    const slabSurcharge = slab?.surcharge?.toString().toLowerCase() === 'yes';
    const surcharge = isSubCategoryUsed ? subCategorySurcharge : slabSurcharge;

    // ✅ Step 0: Top-level match
    if (mainSlab && mainSlab.type === type && !isSubCategoryUsed) {
      const value = parseFloat(mainSlab.greaterthan ?? mainSlab.lessthan ?? "0");
      const symbol = mainSlab.symbol || (mainSlab.lessthan ? "<" : ">");
      const operator = mainSlab.operator;

      const match = checkSuccessRuleVolume(
        count,
        operator,
        parseFloat(mainSlab.rangeFrom || '0'),
        parseFloat(mainSlab.rangeTo || '0'),
        value,
        symbol
      );

      if (match) {
        const flatFee = mainSlab.flat !== ""
          ? parseFloat(mainSlab.flat)
          : (amount * parseFloat(mainSlab.percentage || '0')) / 100;

        const gstRate = parseFloat(mainSlab.gst || '0') || 0;
        const gst = (flatFee * gstRate) / 100;
        const totalAmount = flatFee + gst;

        return {
          flatFee,
          gst,
          totalAmount,
          surcharge,
          isPercentage: mainSlab.flat !== "" ? false : true
        };
      }
    }

    // ✅ Step 1: Fallback to subCategory or categorySlab
    const fallbackSlabs = isSubCategoryUsed ? slab.subCategory : (slab.categorySlab || []);

    for (const item of fallbackSlabs) {
      const subSlab = status === "success" ? item.success : item.failed;
      if (!subSlab || subSlab.type !== type) continue;

      const value = parseFloat(subSlab.greaterthan ?? subSlab.lessthan ?? "0");
      const symbol = subSlab.symbol || (subSlab.lessthan ? "<" : ">");
      const operator = subSlab.operator;

      const match = checkSuccessRuleVolume(
        count,
        operator,
        parseFloat(subSlab.rangeFrom || '0'),
        parseFloat(subSlab.rangeTo || '0'),
        value,
        symbol
      );

      if (match) {
        const flatFee = subSlab.flat !== ""
          ? parseFloat(subSlab.flat)
          : (amount * parseFloat(subSlab.percentage || '0')) / 100;

        const gstRate = parseFloat(subSlab.gst || '0') || 0;
        const gst = (flatFee * gstRate) / 100;
        const totalAmount = flatFee + gst;

        return {
          flatFee,
          gst,
          totalAmount,
          surcharge,
          isPercentage: subSlab.flat !== "" ? false : true
        };
      }
    }
  }

  // If no matches found
  return { flatFee: 0, gst: 0, surcharge: false, isPercentage: false };
}

function getPricingDetails(amount: any, parsedData: any, type: string, status: string) {

  const collectSlabData = parsedData

    .map((item: any) => {
      // Check for different keys starting with 'isSlab', 'status', 'category', etc.
      const slabKey = Object.keys(item).find(key =>
        key.startsWith('TransactionFeeisSlab') ||
        key.startsWith('TransactionFeeiscategorySlab') ||
        key.startsWith('TransactionFeeisCategory')
        //   ||
        //   key.startsWith('TransactionFeeiscategory')
      );
      // If a matching key is found, return the value; otherwise return null
      return slabKey ? item[slabKey] : null;
    })
    // Remove any null entries from the array
    .filter(Boolean);

  if (collectSlabData.length > 0) return calculateSuccessFeeSlab(amount, collectSlabData[0], type)
  const collectStatusData = parsedData
    .map((item: any) => {
      // Check for different keys starting with 'isSlab', 'status', 'category', etc.
      const slabKey = Object.keys(item).find(key =>
        key.startsWith('TransactionFee')
      );
      // If a matching key is found, return the value; otherwise return null
      return slabKey ? item[slabKey] : null;
    })
    // Remove any null entries from the array
    .filter(Boolean);

  if (collectStatusData.length > 0) return calculateSuccessFeeStatus(amount, collectStatusData[0], type, status)


  return 0
}

function getPricingDetailsForVolume(count: number, amount: any, parsedData: any, type: string, status: string) {
  const collectSlabData = parsedData

    .map((item: any) => {
      // Check for different keys starting with 'isSlab', 'status', 'category', etc.
      const slabKey = Object.keys(item).find(key =>
        key.startsWith('TransactionFeeisSlab') ||
        key.startsWith('TransactionFeeiscategorySlab') ||
        key.startsWith('TransactionFeeisCategory')
        //   ||
        //   key.startsWith('TransactionFeeiscategory')
      );
      // If a matching key is found, return the value; otherwise return null
      return slabKey ? item[slabKey] : null;
    })
    // Remove any null entries from the array
    .filter(Boolean);

  if (collectSlabData.length > 0) return calculateSuccessFeeSlabVolume(count, amount, collectSlabData[0], type)
  const collectStatusData = parsedData
    .map((item: any) => {
      // Check for different keys starting with 'isSlab', 'status', 'category', etc.
      const slabKey = Object.keys(item).find(key =>
        key.startsWith('TransactionFee')
      );
      // If a matching key is found, return the value; otherwise return null
      return slabKey ? item[slabKey] : null;
    })
    // Remove any null entries from the array
    .filter(Boolean);

  if (collectStatusData.length > 0) return calculateSuccessFeeStatusVolume(count, amount, collectStatusData[0], type, status)


  return 0
}

function getAcquirerCategorySid(parsedData: any, check = false, Category = 0) {
  // console.log(parsedData,"parsedData ..");
  const getObjectName = {}
  const collectSlabData = parsedData
    .map((item: any) => {
      // Check for different keys starting with 'isSlab', 'status', 'category', etc.
      const slabKey = Object.keys(item).find(key =>
        key.startsWith('TransactionFeeisSlab') ||
        key.startsWith('TransactionFeeiscategorySlab') ||
        key.startsWith('TransactionFeeisCategory')
        //   ||
        //   key.startsWith('TransactionFeeiscategory')
      );
      // If a matching key is found, return the value; otherwise return null
      return slabKey ? item[slabKey] : null;
    })
    // Remove any null entries from the array
    .filter(Boolean);

  if (collectSlabData.length > 0) return getAcquirerCategorySidSlab(collectSlabData[0])

  const collectStatusData = parsedData
    .map((item: any) => {
      // Check for different keys starting with 'isSlab', 'status', 'category', etc.
      const slabKey = Object.keys(item).find(key =>
        key.startsWith('TransactionFee')
      );
      // If a matching key is found, return the value; otherwise return null
      return slabKey ? item[slabKey] : null;
    })
    // Remove any null entries from the array
    .filter(Boolean);

  if (collectStatusData.length > 0) return getAcquirerCategorySidSlab(collectSlabData[0])

}

function getAcquirerCategoryObject(parsedData: any, check = false, Category = 0) {
  // console.log(parsedData,"parsedData ..");
  let getObjectName: any = ''
  const collectSlabData = parsedData
    .map((item: any) => {
      // Check for different keys starting with 'isSlab', 'status', 'category', etc.
      const slabKey = Object.keys(item).find(key =>
        key.startsWith('TransactionFeeisSlab') ||
        key.startsWith('TransactionFeeiscategorySlab') ||
        key.startsWith('TransactionFeeisCategory')
        //   ||
        //   key.startsWith('TransactionFeeiscategory')
      )
      getObjectName = slabKey
      // If a matching key is found, return the value; otherwise return null
      return slabKey ? item[slabKey] : null;
    })
    // Remove any null entries from the array
    .filter(Boolean);

  if (collectSlabData.length > 0) return check ? getAcquirerCategory(collectSlabData[0], Category, getObjectName) : getAcquirerCategorySidSlab(collectSlabData[0])

  const collectStatusData = parsedData
    .map((item: any) => {
      // Check for different keys starting with 'isSlab', 'status', 'category', etc.
      const slabKey = Object.keys(item).find(key =>
        key.startsWith('TransactionFee')
      );
      getObjectName = slabKey
      // If a matching key is found, return the value; otherwise return null
      return slabKey ? item[slabKey] : null;
    })
    // Remove any null entries from the array
    .filter(Boolean);

  if (collectStatusData.length > 0) return check ? getAcquirerCategory(collectSlabData[0], Category, getObjectName) : getAcquirerCategorySidSlab(collectSlabData[0])

}

function toFindMerchantCategoryInAcquirerPercentage(parsedData: any) {
  // console.log(parsedData,"parsedData ..");
  const collectSlabData = parsedData
    .map((item: any) => {
      // Check for different keys starting with 'isSlab', 'status', 'category', etc.
      const slabKey = Object.keys(item).find(key =>
        key.startsWith('TransactionFeeisSlab') ||
        key.startsWith('TransactionFeeiscategorySlab') ||
        key.startsWith('TransactionFeeisCategory')
        //   ||
        //   key.startsWith('TransactionFeeiscategory')
      );
      // If a matching key is found, return the value; otherwise return null
      return slabKey ? item[slabKey] : null;
    })
    // Remove any null entries from the array
    .filter(Boolean);

  if (collectSlabData.length > 0) return getAcquirerCategorySidSlabPercentage(collectSlabData[0])

  const collectStatusData = parsedData
    .map((item: any) => {
      // Check for different keys starting with 'isSlab', 'status', 'category', etc.
      const slabKey = Object.keys(item).find(key =>
        key.startsWith('TransactionFee')
      );
      // If a matching key is found, return the value; otherwise return null
      return slabKey ? item[slabKey] : null;
    })
    // Remove any null entries from the array
    .filter(Boolean);

  if (collectStatusData.length > 0) getAcquirerCategorySidSlabPercentage(collectSlabData[0])

}

function getAcquirerCategorySidSlabPercentage(fieldValues: any) {
  try {

    let percentageIsCheck = false
    const value = fieldValues;
    if (Array.isArray(value)) {
      value.forEach((entry: any) => {

        if (entry.percentage !== "" && entry.surcharge == 'yes')
          percentageIsCheck = true
        if (
          entry.categoryId !== undefined &&
          Array.isArray(entry.subCategory) &&
          entry.subCategory.length > 0
        ) {
          entry.subCategory.forEach((sub: any) => {
            if (sub.percentage !== '' && sub.surcharge == 'yes') {
              percentageIsCheck = true
            }
          });
        }
      });
    }

    return percentageIsCheck

  } catch (error) {
    throw error
  }
}

function toFindMerchantVolume(parsedData: any) {
  // console.log(parsedData,"parsedData ..");
  const collectSlabData = parsedData
    .map((item: any) => {
      // Check for different keys starting with 'isSlab', 'status', 'category', etc.
      const slabKey = Object.keys(item).find(key =>
        key.startsWith('TransactionFeeisSlab') ||
        key.startsWith('TransactionFeeiscategorySlab') ||
        key.startsWith('TransactionFeeisCategory')
        //   ||
        //   key.startsWith('TransactionFeeiscategory')
      );
      // If a matching key is found, return the value; otherwise return null
      return slabKey ? item[slabKey] : null;
    })
    // Remove any null entries from the array
    .filter(Boolean);

  if (collectSlabData.length > 0) return getMerchantVolume(collectSlabData[0])

  const collectStatusData = parsedData
    .map((item: any) => {
      // Check for different keys starting with 'isSlab', 'status', 'category', etc.
      const slabKey = Object.keys(item).find(key =>
        key.startsWith('TransactionFee')
      );
      // If a matching key is found, return the value; otherwise return null
      return slabKey ? item[slabKey] : null;
    })
    // Remove any null entries from the array
    .filter(Boolean);

  if (collectStatusData.length > 0) getMerchantVolume(collectSlabData[0])

}

function getMerchantVolume(fieldValues: any) {
  try {

    let percentageIsCheck = false
    const value = fieldValues;

    if (Array.isArray(value)) {
      value.forEach((entry: any) => {
        if (entry.type == "volume")
          percentageIsCheck = true
        if (
          entry.categoryId !== undefined &&
          Array.isArray(entry.subCategory) &&
          entry.subCategory.length > 0
        ) {
          entry.subCategory.forEach((sub: any) => {
            if (sub.type == "volume") {
              percentageIsCheck = true
            }
          });
        }
        if (entry.categorySlab.length > 0) {
          entry.categorySlab.forEach((sub: any) => {
            if (sub.type == "volume") {
              percentageIsCheck = true
            }
          });
        }
      });
    }

    return percentageIsCheck

  } catch (error) {
    throw error
  }
}

function getAcquirerCategorySidSlab(fieldValues: any) {
  type SubCategory = {
    subCategoryId: number;
    [key: string]: any;
  };

  type CategoryEntry = {
    categoryId?: number;
    subCategory?: SubCategory[];
    [key: string]: any;
  };

  const categoryIds: number[] = [];
  const subCategoryIds: number[] = [];


  const value = fieldValues;
  if (Array.isArray(value)) {
    value.forEach((entry: CategoryEntry) => {
      if (entry.categoryId !== undefined)
        categoryIds.push(entry.categoryId);
      if (
        entry.categoryId !== undefined &&
        Array.isArray(entry.subCategory) &&
        entry.subCategory.length > 0
      ) {
        entry.subCategory.forEach((sub: SubCategory) => {
          if (sub.subCategoryId !== undefined) {
            subCategoryIds.push(sub.subCategoryId);
          }
        });
      }
    });
  }

  return { categoryIds, subCategoryIds }

}

function getAcquirerCategory(fieldValues: any, Category: number, getObjectName: string) {

  const getData: any = []

  const value = fieldValues;
  if (Array.isArray(value)) {
    value.forEach((entry: any) => {
      const matchesCategory = entry.categoryId == Category
      const matchesSubCategory =
        Array.isArray(entry.subCategory) &&
        entry.subCategory.some(
          (sub: any) => sub.subCategoryId == Category
        )

      if (matchesCategory || matchesSubCategory) {
        // If the match is on subCategory, only keep that subCategory entry
        if (matchesSubCategory) {
          const filteredSub = entry.subCategory.filter(
            (sub: any) => sub.subCategoryId == Category
          )
          getData.push({
            ...entry,
            subCategory: filteredSub
          })
        } else {
          getData.push(entry)
        }
      }
    });
  }

  return { getData, getObjectName }

}

async function groupTransactionsBySettlementDate(
  transaction: any,
  cutoffTimes: string[],
  groupedData: any,
  withoutPricingTotalAmount: number,
  merchantAcquirerFee: number,
  merchantFlatPrice: number,
  totalAmountWithPricesDetails: number,
  successFulTransactionCount: number,
  standSettlementTime: string,
  merchantFlatPriceForVolume: number,
  monthYear: string,
  callBack: any
) {
  const finalSettlementDate = transaction.finalSettlementDate.split(" ")[0]

  let applicableCutoffTime = transaction.finalSettlementDate.split(" ")[1]
  const merchantAndSubKey = `${transaction.cp_merchant_id}-${transaction.subbiller_id}`;
  const allowsWeekendSettlement = transaction.allowsWeekendSettlement
  const getFinalSettlementDate = `${finalSettlementDate} ${applicableCutoffTime}`
  if (!groupedData[getFinalSettlementDate]) {
    groupedData[getFinalSettlementDate] = {};
  }

  if (!groupedData[getFinalSettlementDate][merchantAndSubKey]) {
    groupedData[getFinalSettlementDate][merchantAndSubKey] = {
      typeMerchant: false,
      monthYear,
      totalTransactions: 0,
      beforeAddSettlementTat: transaction.trxn_date,
      settlementDate: `${finalSettlementDate} ${applicableCutoffTime}`,
      withoutPricingTotalAmount: 0,
      withPricingTotalAmount: 0,
      merchant_id: transaction.cp_merchant_id,
      subBillerId: transaction.subbiller_id,
      merchantName: transaction.merchantName || "",
      fundingBank: transaction.fundingBank || "",
      cutOffTime: transaction.cutOffTime,
      beneficiaryCode: transaction.beneficiaryCode,
      settlementTat: transaction.settlementTat,
      subBillerName: transaction.subBillerName || "",
      allowsWeekendSettlement,
      merchantAcquirerFee: 0,
      totalAmountWithPricesDetails: 0,
      merchantFlatPrice: 0,
      totalTransactionCount: transaction.totalTransactionCount,
      totalTransactionAmount: transaction.totalTransactionAmount
    };

  }

  // Update aggregated values
  groupedData[getFinalSettlementDate][merchantAndSubKey].merchantAcquirerFee += merchantAcquirerFee;
  groupedData[getFinalSettlementDate][merchantAndSubKey].merchantFlatPrice += merchantFlatPrice;
  groupedData[getFinalSettlementDate][merchantAndSubKey].totalTransactions += successFulTransactionCount;
  groupedData[getFinalSettlementDate][merchantAndSubKey].withoutPricingTotalAmount += withoutPricingTotalAmount;
  groupedData[getFinalSettlementDate][merchantAndSubKey].totalAmountWithPricesDetails += totalAmountWithPricesDetails;
  groupedData[getFinalSettlementDate][merchantAndSubKey].merchantFlatPriceForVolume = merchantFlatPriceForVolume
  callBack(`${finalSettlementDate} ${applicableCutoffTime}`)
  return groupedData;
}

function convertTimesTo24Hour(times: any) {
  return times.map((time12h: any) => {
    const [time, modifier] = time12h.trim().split(" ");
    let [hours, minutes] = time.split(":");

    let h = parseInt(hours, 10);
    if (modifier.toUpperCase() === "PM" && h !== 12) {
      h += 12;
    } else if (modifier.toUpperCase() === "AM" && h === 12) {
      h = 0;
    }

    const hours24 = h.toString().padStart(2, "0");
    return `${hours24}:${minutes.padStart(2, "0")}:00`;
  });

}

async function groupTransactionsBySettlementDateBeforeTask(
  transaction: any,
  groupedTransactions: any,
  key: string,
  cutoffTimes: string[],
  standSettlementTime: string,
  allowsWeekendSettlement: boolean,
  settlementTat: string,
  subBillerName: string,
  merchantLegalName: string
) {
  cutoffTimes = await convertTimesTo24Hour(cutoffTimes); // e.g. [ "17:00:00" ]
  let [day, month, year] = transaction.trxn_date.split(" ")[0].split("/");
  let time = transaction.trxn_date.split(" ")[1];

  const moment = require("moment-timezone");
  // Correct IST parsing
  const transactionDateIST = moment.tz(
    `${day}/${month}/${year} ${time}`,
    "DD/MM/YYYY HH:mm:ss",
    "Asia/Kolkata"
  );
  let dateStr = transactionDateIST.format("YYYY-MM-DD");

  // Determine settlement days
  let settlementDays = 0;
  if (settlementTat.toLowerCase() !== "tday") {
    settlementDays = parseInt(settlementTat.replace("T+", ""), 10);
  }

  let applicableCutoff = cutoffTimes.length > 0 ? cutoffTimes[0] : "00:00:00";

  // Cutoff logic for Tday
  if (settlementTat.toLowerCase() === "tday") {
    const isAfterCutoff = cutoffTimes.some((cutoff) => {
      const txnTime = moment(time, "HH:mm:ss");
      const cutoffTime = moment(cutoff, "HH:mm:ss");
      return txnTime.isSameOrAfter(cutoffTime);
    });

    if (isAfterCutoff) {
      // applicableCutoff = standSettlementTime;
      transactionDateIST.add(1, "day");
      dateStr = transactionDateIST.format("YYYY-MM-DD");
    }
  } else {
    applicableCutoff = standSettlementTime;
  }

  // Compute final settlement date
  let settlementDate = moment.tz(dateStr, "YYYY-MM-DD", "Asia/Kolkata").add(settlementDays, "days");

  // Adjust for weekends
  if (!allowsWeekendSettlement) {
    const dayOfWeek = settlementDate.day();
    if (dayOfWeek === 6) settlementDate.add(2, "days"); // Saturday → Monday
    else if (dayOfWeek === 0) settlementDate.add(1, "day"); // Sunday → Monday
  }

  const finalSettlementDateStr = settlementDate.format("YYYY-MM-DD");

  // Initialize group if needed
  if (!groupedTransactions[key]) groupedTransactions[key] = {};
  if (!groupedTransactions[key].settlementReport) groupedTransactions[key].settlementReport = {};

  if (!groupedTransactions[key].settlementReport[finalSettlementDateStr]) {
    groupedTransactions[key].settlementReport[finalSettlementDateStr] = {
      settlementDate: `${finalSettlementDateStr} ${applicableCutoff}`,
      merchantName: merchantLegalName,
      subBillerName,
      allowsWeekendSettlement,
      subBillerId: transaction.subbiller_id,
      merchantId: transaction.cp_merchant_id,
      expectedTransactionValue: transaction.is_already_reconciliation ? 0 : Number(transaction.amount),
      expectedTransactionVolume: transaction.is_already_reconciliation ? 0 : 1
    };
  } else {
    groupedTransactions[key].settlementReport[finalSettlementDateStr].expectedTransactionValue += transaction.is_already_reconciliation ? 0 : Number(transaction.amount);
    groupedTransactions[key].settlementReport[finalSettlementDateStr].expectedTransactionVolume += transaction.is_already_reconciliation ? 0 : 1;
  }

  return {
    groupedTransactions,
    finalSettlementDate: `${finalSettlementDateStr} ${applicableCutoff}`
  };
}

export {
  getPricingDetails,
  groupTransactionsBySettlementDate,
  groupTransactionsBySettlementDateBeforeTask,
  getAcquirerCategorySid,
  getAcquirerCategorySidSlab,
  toFindMerchantCategoryInAcquirerPercentage,
  toFindMerchantVolume,
  getAcquirerCategoryObject,
  getPricingDetailsForVolume
}
