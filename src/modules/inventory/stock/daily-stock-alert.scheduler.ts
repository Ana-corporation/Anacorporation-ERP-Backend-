import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DailyStockAlertService } from './daily-stock-alert.service';

const CHECK_INTERVAL_MS = 60 * 1000;

@Injectable()
export class DailyStockAlertScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DailyStockAlertScheduler.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly dailyStockAlerts: DailyStockAlertService,
  ) {}

  onModuleInit() {
    if (this.configService.get<string>('DAILY_STOCK_ALERT_JOB_ENABLED') === 'false') {
      this.logger.log('Daily stock alert scheduler disabled (DAILY_STOCK_ALERT_JOB_ENABLED=false)');
      return;
    }

    this.logger.log('Daily stock alert scheduler enabled (checking every 60s)');
    this.timer = setInterval(() => {
      void this.tick();
    }, CHECK_INTERVAL_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.dailyStockAlerts.runScheduledDispatches();
      if (result.sent > 0 || result.failed > 0) {
        this.logger.log(
          `Daily stock alert tick complete: sent=${result.sent}, failed=${result.failed}, skipped=${result.skipped}`,
        );
      }
    } catch (err) {
      this.logger.error('Daily stock alert scheduler tick failed', err instanceof Error ? err.stack : err);
    } finally {
      this.running = false;
    }
  }
}
