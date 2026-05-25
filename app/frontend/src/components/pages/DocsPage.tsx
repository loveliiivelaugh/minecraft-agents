import { Divider, Stack, Typography } from '@mui/material';

export default function DocsPage() {
  return (
    <Stack spacing={3}>
      <Typography variant="h4" sx={{ fontWeight: 700 }}>
        Cockpit Notes
      </Typography>
      <Typography color="text.secondary">
        This app now sits on top of the existing repo-local Minecraft runtime and daemon instead of replacing it.
      </Typography>
      <Divider />
      <Stack spacing={1}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
          Useful references
        </Typography>
        <Typography color="text.secondary">
          - Workspace guide: `README.md`
        </Typography>
        <Typography color="text.secondary">
          - Existing operator CLI: `minecraft-cli/README.md`
        </Typography>
        <Typography color="text.secondary">
          - Frontend map: `app/frontend/APP_MAP.md`
        </Typography>
        <Typography color="text.secondary">
          - Backend map: `app/backend/APP_MAP.md`
        </Typography>
      </Stack>
    </Stack>
  );
}
