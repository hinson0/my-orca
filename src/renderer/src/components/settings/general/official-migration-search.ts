import { translate } from '@/i18n/i18n'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import { GENERAL_SETTING_ANCHORS } from './general-setting-anchors'

export const getMigrationSearchEntry = createLocalizedCatalog(() => ({
  targetSectionId: GENERAL_SETTING_ANCHORS.migration,
  title: translate('migration.title', 'Migrate from official Orca'),
  description: translate(
    'migration.scope',
    'Back up and replace only the selected MyOrca modules. The official data stays unchanged.'
  ),
  keywords: [
    ...translateSearchKeyword('migration.keyword', 'migration', { aliases: ['migrate', 'import'] }),
    ...translateSearchKeyword('migration.restore', 'Restore latest backup')
  ]
}))
