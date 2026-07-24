import { Controller, Get } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { Public } from '../../common/auth';

@Controller('v1/sante')
export class SanteController {
  constructor(private readonly db: DatabaseService) {}

  /** Sonde de disponibilité. N'expose aucune donnée métier. */
  @Public()
  @Get()
  async sante() {
    const t0 = Date.now();
    let base: 'ok' | 'indisponible' = 'ok';
    try {
      await this.db.query('select 1');
    } catch {
      base = 'indisponible';
    }
    return {
      status: base === 'ok' ? 'success' : 'error',
      generatedAt: new Date().toISOString(),
      message: base === 'ok' ? 'Service opérationnel.' : 'Base de données injoignable.',
      base,
      latenceMs: Date.now() - t0,
    };
  }
}
