// const { DefaultAzureCredential } = require("@azure/identity");
// const { LogsQueryClient, LogsQueryResultStatus } = require("@azure/monitor-query");

// const credential = new DefaultAzureCredential();
// const client = new LogsQueryClient(credential);

// class  AZURE_LOG {
//     constructor() {}
//  getContainerLogs = async (containerName:string) => {
//   const workspaceId = "90a1b98f-6944-4c63-bae3-1c8041500eb4"; // GUID
//   if(!containerName || containerName == '' ) return {status:false,message :"Container Name is required . "}
//   const kqlQuery = `
//     ContainerAppConsoleLogs
//     | where TimeGenerated > ago(30m)
//     | where ContainerAppName == ${containerName}
//     | project TimeGenerated, LogEntry
//     | order by TimeGenerated desc
//   `;

//   const result = await client.queryWorkspace(workspaceId, kqlQuery, {
//     duration: "PT30M"
//   });

//   if (result.status === LogsQueryResultStatus.Success) {
//     for (const table of result.tables) {
//       for (const row of table.rows) {
//         console.log(row);
//       }
//     }
//   } else {
//     console.error("Query failed:", result.partialError);
//   }
//   return {status:result.status,message:'',data:  result.tables }
// }

// }

// export default AZURE_LOG

import { ClientSecretCredential } from "@azure/identity";
import {
  LogsQueryClient,
  LogsQueryResultStatus,
} from "@azure/monitor-query";

/**
 * Azure Log Analytics Service
 * Handles querying Azure Container Apps logs using KQL (Kusto Query Language)
 */
class AzureLogService {
  private client: LogsQueryClient | null = null;
  private tenantId: string;
  private clientId: string;
  private clientSecret: string;
  private workspaceId: string;
  private isConfigured: boolean = false;

  constructor() {
    // Get credentials from environment variables
    this.tenantId = process.env.AZURE_TENANT_ID || "";
    this.clientId = process.env.AZURE_CLIENT_ID || "";
    this.clientSecret = process.env.AZURE_CLIENT_SECRET || "";
    this.workspaceId = process.env.AZURE_LOG_ANALYTICS_WORKSPACE_ID || "";

    // Check if all required credentials are present
    this.isConfigured = !!(
      this.tenantId &&
      this.clientId &&
      this.clientSecret &&
      this.workspaceId
    );

    // Warn if credentials are not fully configured
    if (!this.isConfigured) {
      console.warn("⚠️ Azure Log Analytics credentials not fully configured. Check environment variables:");
      console.warn("   AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET, AZURE_LOG_ANALYTICS_WORKSPACE_ID");
      console.warn("   Azure Log Analytics features will be disabled until credentials are configured.");
    } else {
      // Initialize Azure credentials only if all are present
      try {
        const credential = new ClientSecretCredential(
          this.tenantId,
          this.clientId,
          this.clientSecret
        );
        // Initialize Logs Query Client
        this.client = new LogsQueryClient(credential);
      } catch (error) {
        console.error("❌ Failed to initialize Azure Log Analytics client:", error);
        this.isConfigured = false;
        this.client = null;
      }
    }
  }

  /**
   * Check if Azure Log Analytics is properly configured
   */
  private checkConfiguration(): boolean {
    if (!this.isConfigured || !this.client) {
      return false;
    }
    return true;
  }

  /**
   * Query Container App logs using KQL
   * @param options Query options including KQL query, time range, etc.
   * @returns Query results with logs data
   */
  async queryContainerLogs(options: {
    kqlQuery?: string;
    containerAppName?: string;
    startTime?: string;
    endTime?: string;
    workspaceId?: string;
  }): Promise<{
    success: boolean;
    message: string;
    data?: any[];
    error?: string;
  }> {
    try {
      // Check if Azure Log Analytics is configured
      if (!this.checkConfiguration()) {
        return {
          success: false,
          message: "Azure Log Analytics is not configured. Please set the required environment variables: AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET, AZURE_LOG_ANALYTICS_WORKSPACE_ID",
          error: "Azure Log Analytics not configured",
        };
      }

      const {
        kqlQuery,
        containerAppName,
        startTime,
        endTime,
        workspaceId,
      } = options;

      const targetWorkspaceId = workspaceId || this.workspaceId;

      if (!targetWorkspaceId) {
        return {
          success: false,
          message: "Azure Log Analytics Workspace ID is required",
          error: "Workspace ID not configured",
        };
      }

      // Build KQL query if not provided
      let query = kqlQuery;
      if (!query) {
        if (!containerAppName) {
          return {
            success: false,
            message: "Either KQL query or containerAppName is required",
            error: "Missing required parameters",
          };
        }

        // Build default query based on provided parameters
        let timeFilter = "";
        if (startTime && endTime) {
          timeFilter = `| where TimeGenerated between (datetime("${startTime}") .. datetime("${endTime}"))`;
        } else {
          // Default to last 30 minutes if no time range specified
          timeFilter = `| where TimeGenerated > ago(30m)`;
        }

        query = `
          ContainerAppConsoleLogs_CL
          ${timeFilter}
          | where ContainerAppName_s == "${containerAppName}"
          | project TimeGenerated, Log_s, ContainerAppName_s, ContainerGroupName_s
          | order by TimeGenerated desc
        `;
      }

      // Calculate duration for the query (default to 1 hour)
      let duration = "PT1H";
      if (startTime && endTime) {
        const start = new Date(startTime);
        const end = new Date(endTime);
        const diffMs = end.getTime() - start.getTime();
        const diffHours = Math.ceil(diffMs / (1000 * 60 * 60));
        duration = `PT${diffHours}H`;
      }

      console.log(`🔍 Executing KQL query on workspace: ${targetWorkspaceId}`);
      console.log(`📝 Query: ${query.substring(0, 200)}...`);

      // Execute the query (client is guaranteed to be non-null after checkConfiguration)
      if (!this.client) {
        return {
          success: false,
          message: "Azure Log Analytics client is not initialized",
          error: "Client not initialized",
        };
      }

      const result = await this.client.queryWorkspace(targetWorkspaceId, query, {
        duration: duration,
      });

      if (result.status === LogsQueryResultStatus.Success) {
        // Transform the results into a more readable format
        const logs: any[] = [];
        
        for (const table of result.tables) {
          // Get column names
          const columnNames = table.columnDescriptors.map((col: any) => col.name);
          
          // Transform rows into objects
          for (const row of table.rows) {
            const logEntry: any = {};
            columnNames.forEach((colName: string, index: number) => {
              logEntry[colName] = row[index];
            });
            logs.push(logEntry);
          }
        }

        return {
          success: true,
          message: `Successfully retrieved ${logs.length} log entries`,
          data: logs,
        };
      } else {
        console.error("❌ Query failed with partial error:", result.partialError);
        return {
          success: false,
          message: "Query executed with partial errors",
          error: result.partialError?.message || "Unknown error",
          data: result.partialTables ? this.transformTables(result.partialTables) : [],
        };
      }
    } catch (error: any) {
      console.error("❌ Error querying Azure logs:", error);
      return {
        success: false,
        message: "Failed to query Azure logs",
        error: error.message || "Unknown error",
      };
    }
  }

  /**
   * Transform Azure Log Analytics tables into readable format
   */
  private transformTables(tables: any[]): any[] {
    const logs: any[] = [];
    
    for (const table of tables) {
      const columnNames = table.columnDescriptors.map((col: any) => col.name);
      
      for (const row of table.rows) {
        const logEntry: any = {};
        columnNames.forEach((colName: string, index: number) => {
          logEntry[colName] = row[index];
        });
        logs.push(logEntry);
      }
    }
    
    return logs;
  }

  /**
   * Get logs for a specific container app with custom time range
   */
  async getContainerAppLogs(
    containerAppName: string,
    startTime?: string,
    endTime?: string,
    customQuery?: string
  ): Promise<{
    success: boolean;
    message: string;
    data?: any[];
    error?: string;
  }> {
    return this.queryContainerLogs({
      containerAppName,
      startTime,
      endTime,
      kqlQuery: customQuery,
    });
  }
}

export default new AzureLogService();
