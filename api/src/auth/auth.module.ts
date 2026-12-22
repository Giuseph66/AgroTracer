import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { DeviceIdentityService } from '../devices/device-identity.service';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { PolicyService } from './policy.service';

@Global()
@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    PolicyService,
    DeviceIdentityService,
    AuthGuard,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AuthService, PolicyService, DeviceIdentityService],
})
export class AuthModule {}
