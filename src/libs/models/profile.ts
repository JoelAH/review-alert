import mongoose from 'mongoose';

const Schema = mongoose.Schema;

export const ProfileSchema = new Schema({
    subId: { type: String, required: true, unique: true, index: true },
    createdAt: { type: Date, default: new Date() },
    updatedAt: { type: Date, default: new Date() }
});

ProfileSchema.pre('save', function (next) {
    this.updatedAt = new Date()
    next();
});

export interface Profile {
    _id?: any;
    subId?: string,
    createdAt?: Date,
    updatedAt?: Date
}

export const ProfileModel = mongoose.model('Profile', ProfileSchema)