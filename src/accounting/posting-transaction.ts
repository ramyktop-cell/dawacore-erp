import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Enqueue = (args: { data: Prisma.AccountingOutboxCreateInput }) => Promise<void>;
type Options = { isolationLevel?: Prisma.TransactionIsolationLevel; timeout?: number; maxWait?: number };

// Keep the transaction and the post-commit handoff on the same Prisma client.
// The worker is registered by Nest after initialization. Offline maintenance
// scripts without a worker still leave a durable PENDING row.
export async function postingTransaction<T>(
  db: PrismaService,
  write: (tx: Prisma.TransactionClient, enqueue: Enqueue) => Promise<T>,
  options?: Options,
): Promise<T> {
  const ids: string[] = [];
  const result = await db.$transaction(async tx => {
    const enqueue: Enqueue = async args => {
      const row = await tx.accountingOutbox.create({ ...args, select: { id: true } });
      ids.push(row.id);
    };
    return write(tx, enqueue);
  }, options);

  for (const id of ids) {
    try {
      await db.postCommittedEvent?.(id);
    } catch {
      // Never tell the cashier to resubmit a transaction already committed.
      Logger.warn('Accounting recovery required for ' + id, 'PostingTransaction');
    }
  }
  return result;
}
