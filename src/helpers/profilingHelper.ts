/**
 * Centralized Profiling Utility
 * 
 * Provides a reusable profiling system that can be enabled/disabled via environment variable.
 * Can be used across all containers and functions for consistent performance monitoring.
 * 
 * Features:
 * - Step-by-step timing tracking
 * - Memory usage monitoring
 * - Conditional logging based on ENABLE_PROFILING environment variable
 * - Structured profiling data collection
 * - Reusable across all services and functions
 */

/**
 * Check if profiling is enabled via environment variable
 */
export const isProfilingEnabled = (): boolean => {
  const profilingEnv = process.env.ENABLE_PROFILING;
  return profilingEnv === 'true' || 
         profilingEnv === '1' || 
         profilingEnv?.toLowerCase() === 'yes';
};

/**
 * Profiling data structure
 */
export interface ProfilingData {
  [key: string]: any;
  total: number;
  memory: {
    initial: {
      heapUsed: number;
      heapTotal: number;
    };
    final: {
      heapUsed: number;
      heapTotal: number;
    };
  };
}

/**
 * Profiling Manager Class
 * Manages profiling lifecycle for any function
 */
export class ProfilingManager {
  private enabled: boolean;
  private processStartTime: number;
  private initialMemory: NodeJS.MemoryUsage;
  private profile: ProfilingData;
  private functionName: string;

  constructor(functionName: string) {
    this.enabled = isProfilingEnabled();
    this.functionName = functionName;
    this.processStartTime = Date.now();
    this.initialMemory = process.memoryUsage();
    this.profile = {
      total: 0,
      memory: {
        initial: {
          heapUsed: Math.round(this.initialMemory.heapUsed / 1024 / 1024),
          heapTotal: Math.round(this.initialMemory.heapTotal / 1024 / 1024),
        },
        final: {
          heapUsed: 0,
          heapTotal: 0,
        },
      },
    };
  }

  /**
   * Record timing for a specific step
   */
  recordStep(stepName: string, duration: number): void {
    this.profile[stepName] = duration;
  }

  /**
   * Add custom data to profile
   */
  addData(key: string, value: any): void {
    this.profile[key] = value;
  }

  /**
   * Get current profile data
   */
  getProfile(): ProfilingData {
    return this.profile;
  }

  /**
   * Log success summary
   */
  logSuccess(): void {
    if (!this.enabled) return;

    const processEndTime = Date.now();
    this.profile.total = processEndTime - this.processStartTime;
    const finalMemory = process.memoryUsage();
    this.profile.memory.final = {
      heapUsed: Math.round(finalMemory.heapUsed / 1024 / 1024),
      heapTotal: Math.round(finalMemory.heapTotal / 1024 / 1024),
    };

    console.log('\n' + '='.repeat(80));
    console.log(`📊 ${this.functionName.toUpperCase()} - EXECUTION SUMMARY`);
    console.log('='.repeat(80));
    console.log(`✅ Status:            SUCCESS`);
    console.log(`⏱️  Total Time:        ${(this.profile.total / 1000).toFixed(3)}s (${this.profile.total}ms)`);
    console.log(`💾 Memory Used:        ${this.profile.memory.final.heapUsed - this.profile.memory.initial.heapUsed} MB`);
    console.log(`📊 Peak Memory:        ${this.profile.memory.final.heapUsed} MB`);
    
    // Log step timings
    const stepKeys = Object.keys(this.profile).filter(
      key => key !== 'total' && key !== 'memory' && typeof this.profile[key] === 'number'
    );
    if (stepKeys.length > 0) {
      console.log(`\n⏱️  Step Timings:`);
      stepKeys.forEach(stepKey => {
        console.log(`   ${stepKey}:    ${this.profile[stepKey]}ms`);
      });
    }

    // Log custom data (non-number, non-memory fields)
    const customKeys = Object.keys(this.profile).filter(
      key => key !== 'total' && key !== 'memory' && typeof this.profile[key] !== 'number'
    );
    if (customKeys.length > 0) {
      customKeys.forEach(key => {
        const value = this.profile[key];
        if (Array.isArray(value) && value.length > 0) {
          console.log(`\n📋 ${key}:`);
          value.forEach((item: any, idx: number) => {
            if (item.error) {
              console.log(`   ${idx + 1}. ${item.name || item.acquirerName || 'Item'}: ❌ Error - ${item.error} (${item.processingTime || item.time || 0}ms)`);
            } else {
              console.log(`   ${idx + 1}. ${item.name || item.acquirerName || 'Item'}: ✅ ${item.tasksCreated || item.count || 'Completed'} (${item.processingTime || item.time || 0}ms)`);
            }
          });
        } else if (typeof value === 'object' && value !== null) {
          console.log(`\n📋 ${key}:`, JSON.stringify(value, null, 2));
        } else {
          console.log(`   ${key}: ${value}`);
        }
      });
    }

    console.log('='.repeat(80) + '\n');
  }

  /**
   * Log error summary
   */
  logError(error: Error | string): void {
    const processEndTime = Date.now();
    this.profile.total = processEndTime - this.processStartTime;
    const finalMemory = process.memoryUsage();
    this.profile.memory.final = {
      heapUsed: Math.round(finalMemory.heapUsed / 1024 / 1024),
      heapTotal: Math.round(finalMemory.heapTotal / 1024 / 1024),
    };

    const errorMessage = error instanceof Error ? error.message : error;

    if (this.enabled) {
      console.error('\n' + '='.repeat(80));
      console.error(`❌ ${this.functionName.toUpperCase()} - EXECUTION FAILED`);
      console.error('='.repeat(80));
      console.error(`⏱️  Total Time:        ${(this.profile.total / 1000).toFixed(3)}s (${this.profile.total}ms)`);
      console.error(`❌ Error:             ${errorMessage}`);
      console.error(`📊 Memory Used:       ${this.profile.memory.final.heapUsed - this.profile.memory.initial.heapUsed} MB`);
      console.error('='.repeat(80) + '\n');
    } else {
      // Still log basic error even when profiling is disabled
      console.error(`❌ ${this.functionName.toUpperCase()} - Error: ${errorMessage}`);
    }
  }

  /**
   * Get profile summary for API response
   */
  getSummary(): any {
    const processEndTime = Date.now();
    this.profile.total = processEndTime - this.processStartTime;
    const finalMemory = process.memoryUsage();
    this.profile.memory.final = {
      heapUsed: Math.round(finalMemory.heapUsed / 1024 / 1024),
      heapTotal: Math.round(finalMemory.heapTotal / 1024 / 1024),
    };

    return {
      totalTime: this.profile.total,
      memoryUsed: this.profile.memory.final.heapUsed - this.profile.memory.initial.heapUsed,
      peakMemory: this.profile.memory.final.heapUsed,
      ...this.profile,
    };
  }
}

/**
 * Create a profiling manager instance
 */
export const createProfiler = (functionName: string): ProfilingManager => {
  return new ProfilingManager(functionName);
};

