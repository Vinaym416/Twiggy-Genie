import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

// Reuse one PrismaClient for the API process.
export const prisma = new PrismaClient();

export default prisma;
