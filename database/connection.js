// Shared MongoDB connection for the server, its scripts and the database tests.
const mongoose = require('mongoose');

// Connects Mongoose and returns the connection. Settings come from the arguments,
// then MONGODB_URI / MONGODB_DB_NAME, then the local Docker Compose defaults.
async function connectDatabase({
  uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/sidequest_dev',
  dbName = process.env.MONGODB_DB_NAME || 'sidequest_dev',
} = {}) {
  await mongoose.connect(uri, {
    dbName,
    // Fail after 5 s instead of Mongoose's 30 s default when MongoDB isn't running.
    serverSelectionTimeoutMS: 5000,
  });
  return mongoose.connection;
}

// Closes the connection so scripts and tests can exit cleanly.
async function disconnectDatabase() {
  await mongoose.disconnect();
}

module.exports = { connectDatabase, disconnectDatabase };
