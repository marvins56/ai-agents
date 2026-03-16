require('dotenv').config();

module.exports = {
  port: parseInt(process.env.PORT || '4001', 10),
  maxResults: parseInt(process.env.MAX_RESULTS || '50', 10),
  outputMode: process.env.OUTPUT_MODE || 'json', // json | csv | webhook | postgres
  webhookUrl: process.env.WEBHOOK_URL || '',
  databaseUrl: process.env.DATABASE_URL || '',
  dbTable: process.env.DB_TABLE || 'scraped_businesses',
  engineUrl: process.env.ENGINE_URL || '',
  agentApiKey: process.env.AGENT_API_KEY || '',
};
