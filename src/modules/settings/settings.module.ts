import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { SettingsService } from './services/settings.service';
import { CurrencyService } from './services/currency.service';
import { SettingsController } from './controllers/settings.controller';
import { CurrencyController } from './controllers/currency.controller';

@Global()
@Module({
  imports: [PrismaModule],
  controllers: [SettingsController, CurrencyController],
  providers: [SettingsService, CurrencyService],
  exports: [SettingsService, CurrencyService],
})
export class SettingsModule {}
