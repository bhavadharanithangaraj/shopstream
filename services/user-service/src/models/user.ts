import { Schema, model, type InferSchemaType } from 'mongoose';

/**
 * A Mongoose SCHEMA describes the shape of a document and its validation rules.
 * A MODEL is the class we use to read and write that collection ("users").
 */
const userSchema = new Schema(
  {
    // unique: true creates a UNIQUE INDEX in MongoDB: two users can never share an email.
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    // select: false = never returned by queries unless asked for explicitly (+passwordHash).
    passwordHash: { type: String, required: true, select: false },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    role: { type: String, enum: ['customer', 'admin'], default: 'customer', required: true },
  },
  { timestamps: true }, // adds createdAt and updatedAt automatically
);

export type UserDoc = InferSchemaType<typeof userSchema> & { _id: import('mongoose').Types.ObjectId };

export const User = model('User', userSchema);

/** What the API returns: never the password hash. */
export function toPublicUser(u: Pick<UserDoc, '_id' | 'email' | 'name' | 'role'>) {
  return { id: u._id.toString(), email: u.email, name: u.name, role: u.role };
}
