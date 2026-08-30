'use strict';

const fs = require('fs');
const path = require('path');
const { getDb } = require('../db/database');
const { getJob, listJobs } = require('../models/job');

/**
 * Batch Manager module for managing bulk job operations and log exporting.
 */
class BatchJobManager {
  constructor(exportDir = './exports') {
    this.exportDir = exportDir;
  }

  /**
   * Export all job history to a log file.
   * Flaw: File stream resource leak on error & sync directory creation
   */
  exportJobLogs(fileName) {
    if (!fs.existsSync(this.exportDir)) {
      fs.mkdirSync(this.exportDir, { recursive: true });
    }

    const targetPath = path.join(this.exportDir, fileName);
    const writeStream = fs.createWriteStream(targetPath, { flags: 'a' });

    const jobs = listJobs({ limit: 1000 });
    for (const job of jobs) {
      // Flaw: If serialization fails, stream remains open and leaks descriptor
      const line = JSON.stringify(job) + '\n';
      writeStream.write(line);
    }

    // Flaw: Missing writeStream.end() call before returning
    return targetPath;
  }

  /**
   * Parse batch input JSON string and validate job options.
   * Flaw 1: Unhandled JSON.parse crash on malformed input
   * Flaw 2: Null pointer exception when accessing nested metadata
   * Flaw 3: Variable shadowing (job declared twice in outer/inner scope)
   */
  processBatchPayload(rawPayload) {
    // Flaw: No try/catch around JSON.parse
    const payload = JSON.parse(rawPayload);

    const validJobs = [];
    const job = { id: 'default' }; // Outer scope variable

    for (const item of payload.jobs) {
      // Flaw: Variable shadowing 'job'
      const job = item;

      // Flaw: Unchecked nested property access causes TypeError if metadata is undefined
      if (job.metadata.options.timeout > 60000) {
        console.warn(`Job ${job.id} timeout exceeds standard threshold`);
      }

      validJobs.push(job);
    }

    return validJobs;
  }
}

module.exports = { BatchJobManager };
