import type { Pool } from 'pg';
import {
  normalizeNewUser,
  type NewUser,
  type User,
  type UserRepository,
  type UserRole,
} from '../domain/user.js';
import { translatePostgresError } from './postgres-errors.js';

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: string;
  created_at: Date;
  updated_at: Date;
}

function mapRow(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    passwordHash: row.password_hash,
    role: row.role as UserRole,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class PostgresUserRepository implements UserRepository {
  constructor(private readonly pool: Pool) {}

  async insert(input: NewUser): Promise<User> {
    const normalized = normalizeNewUser(input);
    try {
      const { rows } = await this.pool.query<UserRow>(
        `INSERT INTO users (email, display_name, password_hash, role)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, display_name, password_hash, role, created_at, updated_at`,
        [normalized.email, normalized.displayName, normalized.passwordHash, normalized.role],
      );
      return mapRow(rows[0]);
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not insert the user.');
    }
  }

  async findById(id: string): Promise<User | null> {
    try {
      const { rows } = await this.pool.query<UserRow>(
        `SELECT id, email, display_name, password_hash, role, created_at, updated_at
           FROM users WHERE id = $1`,
        [id],
      );
      return rows[0] ? mapRow(rows[0]) : null;
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not read the user.');
    }
  }

  async findByEmail(email: string): Promise<User | null> {
    const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
    try {
      const { rows } = await this.pool.query<UserRow>(
        `SELECT id, email, display_name, password_hash, role, created_at, updated_at
           FROM users WHERE email = $1`,
        [normalized],
      );
      return rows[0] ? mapRow(rows[0]) : null;
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not read the user.');
    }
  }
}
