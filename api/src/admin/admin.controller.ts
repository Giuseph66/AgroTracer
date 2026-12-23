import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateBy,
  ValidateIf,
} from 'class-validator';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';

import { AREAS, LEVELS, Limits } from '../auth/access';
import { RequirePermission } from '../auth/permission.decorator';
import { ROLE_CODES } from '../auth/policy.service';
import { AuthPrincipal, UI_MODES, UiMode as UiModeName } from '../auth/auth.types';
import { Phone } from '../database/phone';
import { AdminService } from './admin.service';
import { RolesService } from './roles.service';

/** Modo da interface travado para a pessoa; nulo = ela escolhe. */
function UiMode(): PropertyDecorator {
  return (target, key) => {
    ValidateIf((_, value) => value !== undefined && value !== null)(target, key);
    IsIn(UI_MODES)(target, key);
  };
}

class CreateUserDto {
  @IsString()
  @MinLength(2)
  name: string;

  /** Sem e-mail e senha, a pessoa entra só pelo código do celular. */
  @ValidateIf((body: CreateUserDto) => body.email !== undefined || body.password !== undefined)
  @IsEmail()
  email?: string;

  @ValidateIf((body: CreateUserDto) => body.email !== undefined || body.password !== undefined)
  @IsString()
  @MinLength(8)
  password?: string;

  @Phone()
  phone?: string | null;

  @UiMode()
  uiMode?: UiModeName | null;

  /** Papéis prontos. */
  @IsOptional()
  @IsArray()
  @IsIn(ROLE_CODES, { each: true })
  roles?: string[];

  /** Papéis que a organização criou. Um dos dois é obrigatório. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID(undefined, { each: true })
  customRoleIds?: string[];

  /** Fazendas em que trabalha; lista vazia = todas, até as novas. Sem o campo, só a que está aberta. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  propertyIds?: string[];

  /** Cadastro da frota que é desta pessoa; sem ele, motorista ganha um novo. */
  @IsOptional()
  @IsUUID()
  driverId?: string;
}

class DriverLinkDto {
  @IsOptional()
  @IsUUID()
  driverId?: string;
}

class UpdateUserDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @MinLength(8)
  password?: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'SUSPENDED'])
  status?: 'ACTIVE' | 'SUSPENDED';

  /** O que não vier fica como está; a pessoa precisa terminar com algum papel. */
  @IsOptional()
  @IsArray()
  @IsIn(ROLE_CODES, { each: true })
  roles?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID(undefined, { each: true })
  customRoleIds?: string[];

  @Phone()
  phone?: string | null;

  @UiMode()
  uiMode?: UiModeName | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  propertyIds?: string[];

  @IsOptional()
  @IsUUID()
  driverId?: string;

  /** Perdeu o celular da verificação: volta a entrar só com a senha. */
  @IsOptional()
  @IsBoolean()
  resetTwoStep?: boolean;
}

const BASE_CODES = ROLE_CODES.filter((code) => code !== 'ADMP' && code !== 'PUBL');

/** Só área conhecida com nível conhecido. */
const IsLimits = () => ValidateBy({
  name: 'isLimits',
  validator: {
    validate: (value) => !!value && typeof value === 'object' && !Array.isArray(value) &&
      Object.entries(value).every(([area, level]) =>
        (AREAS as readonly string[]).includes(area) && (LEVELS as readonly unknown[]).includes(level)),
    defaultMessage: () => 'escolha, em cada parte, entre registrar, só ver ou não ver',
  },
});

/** Criar exige nome e papel de partida; mudar aceita só o que muda. O serviço confere. */
class RoleDto {
  @IsOptional()
  @IsString({ message: 'dê um nome ao papel' })
  @MaxLength(60, { message: 'nome longo demais' })
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'descrição longa demais' })
  description?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'escolha de que papel este parte' })
  @IsIn(BASE_CODES, { each: true, message: 'escolha entre os papéis prontos da fazenda' })
  baseRoles?: string[];

  /** Só o que se tira: `{"HEALTH":"READ","SHIPMENTS":"NONE"}`. */
  @IsOptional()
  @IsLimits()
  limits?: Limits;
}

@Controller('admin')
@RequirePermission('users.manage')
export class AdminController {
  constructor(private readonly admin: AdminService, private readonly access: RolesService) {}

  @Get('roles')
  async roles(@Req() request: { user: AuthPrincipal }) {
    return { data: await this.access.list(request.user) };
  }

  @Post('roles')
  async createRole(@Req() request: { user: AuthPrincipal }, @Body() body: RoleDto) {
    return { data: await this.access.create(request.user, body) };
  }

  @Patch('roles/:roleId')
  async updateRole(
    @Req() request: { user: AuthPrincipal },
    @Param('roleId', new ParseUUIDPipe()) roleId: string,
    @Body() body: RoleDto,
  ) {
    return { data: await this.access.update(request.user, roleId, body) };
  }

  @Post('roles/:roleId/archive')
  @HttpCode(200)
  async archiveRole(
    @Req() request: { user: AuthPrincipal },
    @Param('roleId', new ParseUUIDPipe()) roleId: string,
  ) {
    return { data: await this.access.archive(request.user, roleId) };
  }

  @Get('users')
  async users(@Req() request: { user: AuthPrincipal }) {
    return { data: await this.admin.users(request.user) };
  }

  @Post('users')
  async create(
    @Req() request: { user: AuthPrincipal },
    @Body() body: CreateUserDto,
  ) {
    return { data: await this.admin.create(request.user, body) };
  }

  @Patch('users/:userId')
  async update(
    @Req() request: { user: AuthPrincipal },
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body() body: UpdateUserDto,
  ) {
    return { data: await this.admin.update(request.user, userId, body) };
  }

  @Get('drivers')
  async unlinkedDrivers(@Req() request: { user: AuthPrincipal }) {
    return { data: await this.admin.unlinkedDrivers(request.user) };
  }

  @Post('users/:userId/driver')
  async makeDriver(
    @Req() request: { user: AuthPrincipal },
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body() body: DriverLinkDto,
  ) {
    return { data: await this.admin.makeDriver(request.user, userId, body.driverId) };
  }

  @Post('users/:userId/release-phone')
  async releasePhone(
    @Req() request: { user: AuthPrincipal },
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ) {
    return { data: await this.admin.releasePhone(request.user, userId) };
  }

  /** Código de 8 números para a pessoa entrar no celular sem digitar senha. */
  @Post('users/:userId/pairing-code')
  async pairingCode(
    @Req() request: { user: AuthPrincipal },
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ) {
    return { data: await this.admin.pairingCode(request.user, userId) };
  }
}
