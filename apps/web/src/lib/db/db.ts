import "server-only";
import mongoose from 'mongoose'

const MONGODB_URI = process.env.DB_URI
const dbObj: { conn: Promise<typeof mongoose> | null } = { conn: null };
let connected = false;

async function dbConnect() {
    if (!MONGODB_URI) {
        throw new Error(
            'Please define the MONGODB_URI environment variable.',
        )
    }
    if (connected && mongoose.connection.readyState === 0) {
        dbObj.conn = null;
        connected = false;
    }
    if (dbObj.conn == null) {
        dbObj.conn = mongoose.connect(MONGODB_URI, {
          serverSelectionTimeoutMS: 5000,
        }).then(() => {
          connected = true;
          return mongoose;
        });
    }
    const attempt = dbObj.conn;
    try {
        await attempt;
    } catch (error) {
        if (dbObj.conn === attempt) {
          dbObj.conn = null;
          connected = false;
        }
        throw error;
    }
    return dbObj;
}

export default dbConnect
