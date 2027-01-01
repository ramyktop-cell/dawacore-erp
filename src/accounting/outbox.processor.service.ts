import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AccountingService } from './accounting.service';
import { AccountingEventListener } from './accounting.listener';

@Injectable()
export class OutboxProcessorService {
  private readonly logger = new Logger(OutboxProcessorService.name);
  private readonly MAX_RETRIES = 3;

  constructor(
    private readonly prisma: PrismaService,
    private readonly accountingService: AccountingService,
    private readonly accountingEventListener: AccountingEventListener,
  ) {}

  onModuleInit() {
    this.prisma.postCommittedEvent = id => this.processPending(id);
  }

  onModuleDestroy() {
    delete this.prisma.postCommittedEvent;
  }

  /**
   * تشغيل كل دقيقة لمعالجة الأحداث المعلقة في صندوق الصادر المحاسبي
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async processOutbox() {
    const stale = new Date(Date.now() - 10 * 60 * 1000);
    // استعادة الأحداث التي بقيت PROCESSING بسبب توقف مفاجئ للخدمة.
    await this.prisma.accountingOutbox.updateMany({
      where: {
        status: 'PROCESSING',
        OR: [{ processedAt: { lt: stale } }, { processedAt: null, createdAt: { lt: stale } }],
      },
      data: { status: 'PENDING', processedAt: null, processedBy: null, error: 'Recovered after interrupted processing' },
    });
    await this.processPending();
  }

  private async processPending(id?: string) {
    const pendingEvents = await this.prisma.accountingOutbox.findMany({
      where: {
        ...(id ? { id } : {}),
        status: 'PENDING',
        retryCount: { lt: this.MAX_RETRIES },
      },
      orderBy: { createdAt: 'asc' },
      take: id ? 1 : 10, // معالجة 10 أحداث في كل دورة
    });

    if (pendingEvents.length === 0) {
      return;
    }

    this.logger.debug(`⏳ بدء معالجة ${pendingEvents.length} حدث في صندوق الصادر المحاسبي...`);

    for (const event of pendingEvents) {
      const owner = (id ? 'direct-' : 'retry-') + randomUUID();
      const owned = { id: event.id, status: 'PROCESSING', processedBy: owner };
      try {
        const claimed = await this.prisma.accountingOutbox.updateMany({
          where: { id: event.id, status: 'PENDING', retryCount: event.retryCount },
          data: { status: 'PROCESSING', processedAt: new Date(), processedBy: owner },
        });
        if (claimed.count !== 1) continue;
        this.logger.log(`🔄 معالجة الحدث: ${event.id} (${event.eventType})`);

        // توجيه الحدث إلى المعالج المناسب (دعم كامل لكافة أحداث صندوق الصادر المحاسبي H07)
        if (event.eventType === 'SALE_COMPLETED') {
          const payload = event.payload as any;
          await this.accountingEventListener.handleSaleCompleted(payload);
        } else if (event.eventType === 'SHIFT_CLOSED' || event.eventType === 'SHIFT_APPROVED') {
          const payload = event.payload as any;
          await this.accountingEventListener.handleShiftDifference(payload);
        } else if (event.eventType === 'SALE_RETURNED') {
          const payload = event.payload as any;
          await this.accountingEventListener.handleSaleReturned({ ...payload, outboxId: undefined });
        } else if (event.eventType === 'STOCK_COUNT_APPROVED') {
          const payload = event.payload as any;
          await this.accountingEventListener.handleStockCountApproved({ ...payload, outboxId: undefined });
        } else if (event.eventType === 'EXPENSE_CREATED') {
          const payload = event.payload as any;
          await this.accountingEventListener.handleExpenseCreated(payload);
        } else if (event.eventType === 'PURCHASE_RECEIVED') {
          const payload = event.payload as any;
          await this.accountingEventListener.handlePurchaseReceived(payload);
        } else if (event.eventType === 'CUSTOMER_PAYMENT_RECEIVED') {
          const payload = event.payload as any;
          await this.accountingEventListener.handleCustomerPaymentReceived({ ...payload, outboxId: undefined });
        } else if (event.eventType === 'RECEIPT_CREATED') {
          const payload = event.payload as any;
          await this.accountingEventListener.handleReceiptCreated(payload);
        } else if (event.eventType === 'RECEIPT_CANCELLED') {
          const payload = event.payload as any;
          await this.accountingEventListener.handleReceiptCancelled({ ...payload, outboxId: undefined });
        } else {
          this.logger.error(`⚠️ نوع الحدث غير معروف في صندوق الصادر المحاسبي: ${event.eventType}`);
          throw new Error(`نوع الحدث غير مدعوم في صندوق الصادر: ${event.eventType}`);
        }

        // تحديث حالة الحدث إلى معالج بشكل ذري وآمن (Idempotent Status Update)
        await this.prisma.accountingOutbox.updateMany({
          where: owned,
          data: {
            status: 'PROCESSED',
            error: null,
            processedAt: new Date(),
          },
        });

        this.logger.log(`✅ تم معالجة الحدث بنجاح: ${event.id}`);
      } catch (error: any) {
        const newRetryCount = event.retryCount + 1;
        const status = newRetryCount >= this.MAX_RETRIES ? 'FAILED' : 'PENDING';

        await this.prisma.accountingOutbox.updateMany({
          where: owned,
          data: {
            retryCount: newRetryCount,
            status,
            processedBy: null,
            error: error.message,
            processedAt: status === 'FAILED' ? new Date() : null,
          },
        });

        if (status === 'FAILED') {
          this.logger.error(`❌ فشل الحدث ${event.id} بعد ${this.MAX_RETRIES} محاولات: ${error.message}`);
        } else {
          this.logger.warn(`⚠️ إعادة محاولة الحدث ${event.id} (${newRetryCount}/${this.MAX_RETRIES})`);
        }
      }
    }
  }
}
