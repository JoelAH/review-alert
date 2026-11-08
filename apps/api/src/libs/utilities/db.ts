import mongoose from 'mongoose';

let connection: Promise<typeof mongoose> | null = null;
let connected = false;

export async function connectDB(uri: string | undefined = process.env.DB_URI) {
    if (!uri) throw new Error('Please define the DB_URI environment variable.');

    if (connected && mongoose.connection.readyState === 0) {
        connection = null;
        connected = false;
    }
    if (!connection) {
        connection = mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 }).then(db => {
            connected = true;
            return db;
        });
    }

    const attempt = connection;
    try {
        return await attempt;
    } catch (error) {
        if (connection === attempt) {
            connection = null;
            connected = false;
        }
        throw error;
    }
}
