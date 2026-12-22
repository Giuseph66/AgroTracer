import { Body, Controller, Get, HttpCode, Ip, Post, Req } from '@nestjs/common';
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

import { AuthService } from './auth.service';
import { AuthPrincipal } from './auth.types';
import { Public } from './public.decorator';

class DeviceInfoDto {
  /** Gerado uma vez por instalação do app; dá sequência própria ao aparelho. */
  @IsOptional()
  @IsUUID()
  installationId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  model?: string;
}

class PairDto extends DeviceInfoDto {
  @Matches(/^\d{8}$/)
  code: string;
}

class ChangePasswordDto {
  @IsString({ message: 'informe a senha atual' })
  @MinLength(1, { message: 'informe a senha atual' })
  @MaxLength(200, { message: 'senha longa demais' })
  currentPassword: string;

  /** Mesma regra de quando o administrador cria a senha. */
  @IsString({ message: 'informe a senha nova' })
  @MinLength(8, { message: 'a senha nova precisa de pelo menos 8 caracteres' })
  @MaxLength(200, { message: 'senha longa demais' })
  newPassword: string;
}

class DevLoginDto extends DeviceInfoDto {
  @IsOptional()
  @IsBoolean()
  web?: boolean;

  @IsEmail()
  email: string;

  @IsString()
  @MinLength(4)
  password: string;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Get('config')
  config() {
    return this.auth.config();
  }

  @Public()
  @Post('dev-login')
  devLogin(@Body() body: DevLoginDto, @Ip() ip: string) {
    return this.auth.devLogin(body.email, body.password, body, ip);
  }

  @Public()
  @Post('pair')
  @HttpCode(200)
  pair(@Body() body: PairDto, @Ip() ip: string) {
    return this.auth.pair(body.code, body, ip);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Req() request: { headers: { authorization: string } }) {
    return this.auth.refresh(request.headers.authorization.slice(7));
  }

  @Get('password')
  async password(@Req() request: { user?: AuthPrincipal }) {
    return { data: { canChange: await this.auth.canChangePassword(request.user!) } };
  }

  @Post('password')
  @HttpCode(200)
  changePassword(@Body() body: ChangePasswordDto, @Req() request: { user?: AuthPrincipal }) {
    return this.auth.changePassword(request.user!, body.currentPassword, body.newPassword);
  }

  @Get('me')
  me(@Req() request: { user?: AuthPrincipal }) {
    return { data: request.user ?? null };
  }
}
