# Batch Transaction Fields Update Function - Usage Guide

## Overview
This directory contains PostgreSQL functions for efficiently batch updating transaction fields in the `reportTransactionsNonDirect` table.

## Files
- `create_update_transaction_fields_batch_function.sql` - SQL script to create the batch update and rollback functions

## Prerequisites
- PostgreSQL database access with CREATE FUNCTION permissions
- Access to the `reportschema` schema
- DBA privileges to execute the SQL script

## Installation

### Step 1: Create the Functions
Execute the SQL script as a database administrator:

```bash
psql -U your_database_user -d your_database_name -f create_update_transaction_fields_batch_function.sql
```

Or connect to your database and run the SQL script manually:

```sql
\i create_update_transaction_fields_batch_function.sql
```

### Step 2: Verify Functions Created
```sql
SELECT routine_name, routine_type 
FROM information_schema.routines 
WHERE routine_schema = 'reportschema' 
  AND routine_name IN (
    'update_transaction_fields_batch', 
    'rollback_transaction_fields_batch'
  );
```

### Step 3: Grant Permissions (if needed)
```sql
GRANT EXECUTE ON FUNCTION reportschema.update_transaction_fields_batch TO your_application_role;
GRANT EXECUTE ON FUNCTION reportschema.rollback_transaction_fields_batch TO your_application_role;
```

## Functions

### 1. `update_transaction_fields_batch`
Batch updates transaction fields for multiple transactions in a single operation.

**Parameters:**
- `p_transaction_ids` (BIGINT[]): Array of transaction IDs
- `p_settlement_funding_amounts` (NUMERIC[]): Array of settlement funding amounts
- `p_transaction_fees` (NUMERIC[]): Array of transaction fees
- `p_transaction_taxes` (NUMERIC[]): Array of transaction taxes
- `p_net_settlement_amounts` (NUMERIC[]): Array of net settlement amounts
- `p_created_start` (DATE): Start date for filtering by created_date
- `p_created_end` (DATE): End date for filtering by created_date

**Returns:**
- INTEGER: Number of rows updated

**Example Usage:**
```sql
SELECT reportschema.update_transaction_fields_batch(
  ARRAY[1, 2, 3]::BIGINT[],
  ARRAY[100.50, 200.75, 150.25]::NUMERIC[],
  ARRAY[2.50, 5.00, 3.75]::NUMERIC[],
  ARRAY[0.45, 0.90, 0.68]::NUMERIC[],
  ARRAY[97.55, 194.85, 145.82]::NUMERIC[],
  '2025-01-01'::DATE,
  '2025-01-31'::DATE
);
```

### 2. `rollback_transaction_fields_batch`
Rolls back transaction field updates by restoring previous values.

**Parameters:**
- Same as `update_transaction_fields_batch`, but with old values

**Returns:**
- INTEGER: Number of rows rolled back

**Example Usage:**
```sql
SELECT reportschema.rollback_transaction_fields_batch(
  ARRAY[1, 2, 3]::BIGINT[],
  ARRAY[100.00, 200.00, 150.00]::NUMERIC[],  -- Old settlement_funding_amounts
  ARRAY[2.00, 4.00, 3.00]::NUMERIC[],        -- Old transaction_fees
  ARRAY[0.36, 0.72, 0.54]::NUMERIC[],        -- Old transaction_taxes
  ARRAY[97.64, 195.28, 146.46]::NUMERIC[],   -- Old net_settlement_amounts
  '2025-01-01'::DATE,
  '2025-01-31'::DATE
);
```

## Features

### ✅ Safety Features
- **Array Length Validation**: Ensures all input arrays have matching lengths
- **Date Range Filtering**: Only updates transactions within the specified date range
- **Transaction Atomicity**: Each function call is automatically wrapped in a transaction
- **Error Handling**: Comprehensive error messages with context

### ✅ Performance Features
- **Batch Processing**: Updates multiple transactions in a single database operation
- **Efficient Updates**: Uses `unnest` for fast array-based updates
- **Minimal Locking**: Reduces lock contention compared to row-by-row updates

## Usage in Application Code

The TypeScript implementation uses **database transactions** for automatic rollback:
1. Wraps all operations in `BEGIN`/`COMMIT` transaction blocks
2. Calls the batch update function within the transaction
3. Automatically rolls back on errors or process crashes
4. PostgreSQL handles rollback even if the application crashes (heap error, etc.)

### Transaction-Based Rollback
The `calculatingVolume` function uses explicit database transactions:

```typescript
await clientReport.query("BEGIN");
try {
  // All batch updates happen here
  await this.batchUpdateTransactionFields(...);
  // Other operations...
  await clientReport.query("COMMIT");
} catch (error) {
  await clientReport.query("ROLLBACK");
  throw error;
}
```

**Benefits:**
- ✅ **Crash-safe**: If container crashes with heap error, PostgreSQL automatically rolls back
- ✅ **Automatic**: No need to manually track rollback data in application memory
- ✅ **Reliable**: Database-level transaction guarantees
- ✅ **Standard practice**: Follows PostgreSQL transaction best practices

### Manual Rollback (Optional)
The `rollbackTransactionFields` method is available for manual rollback if needed, but the primary rollback mechanism is through database transactions.

## Troubleshooting

### Error: "Array lengths do not match"
**Solution**: Ensure all input arrays (transaction_ids, amounts, fees, etc.) have the same length.

### Error: "Function does not exist"
**Solution**: Verify the functions were created successfully using the verification query above.

### Error: "Permission denied"
**Solution**: Grant EXECUTE permissions on the functions to your application role.

### Updated count mismatch
**Possible causes:**
- Transactions don't exist with the given IDs
- Transactions are outside the date range
- Transactions were deleted before update

## Maintenance

### Updating Functions
To update the functions, simply re-run the SQL script. The `CREATE OR REPLACE` statement will update existing functions without dropping them.

### Monitoring
Monitor function performance using:
```sql
SELECT * FROM pg_stat_user_functions 
WHERE schemaname = 'reportschema' 
  AND funcname LIKE '%transaction_fields_batch%';
```

## Notes
- The functions are idempotent and can be called multiple times safely
- Old values must be captured before calling the update function for rollback to work
- Date range filtering adds an extra safety layer to prevent accidental updates
- All numeric values are stored as NUMERIC type for precision

