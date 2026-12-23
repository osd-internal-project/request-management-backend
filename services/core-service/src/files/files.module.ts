import { Module } from '@nestjs/common';
import { RunNumberClientModule } from '../run-number/run-number-client.module';
import { FileRegistry } from './file-registry.service';
import { StoredFileRepository } from './stored-file.repository';

@Module({
  imports: [RunNumberClientModule],
  providers: [FileRegistry, StoredFileRepository],
  exports: [FileRegistry],
})
export class FilesModule {}
