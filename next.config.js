/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // The Databricks route globs its snapshot folder at request time, so make sure the
    // whole folder is bundled with the serverless function.
    outputFileTracingIncludes: {
      '/api/databricks': ['./data/databricks/snapshots/**/*'],
      '/api/sentiment': ['./data/sentiment/snapshots/**/*'],
    },
  },
};

module.exports = nextConfig;
