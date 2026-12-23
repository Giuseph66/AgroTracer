import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';

import { DeviceAddressInterceptor } from './device-address';
import { DevicesController } from './devices.controller';

@Module({
  controllers: [DevicesController],
  providers: [{ provide: APP_INTERCEPTOR, useClass: DeviceAddressInterceptor }],
})
export class DevicesModule {}
