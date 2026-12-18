import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { BookingsModule } from './bookings/bookings.module.js';
import { ChargeTypesModule } from './charge-types/charge-types.module.js';
import { FinanceModule } from './finance/finance.module.js';
import { PartiesModule } from './parties/parties.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { QuotationsModule } from './quotations/quotations.module.js';
import { ReferencesModule } from './references/references.module.js';
import { ShipmentsModule } from './shipments/shipments.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    AuthModule,
    ReferencesModule,
    PartiesModule,
    ChargeTypesModule,
    QuotationsModule,
    BookingsModule,
    ShipmentsModule,
    UsersModule,
    FinanceModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
