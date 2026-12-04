import { useState } from 'react';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card } from '../../../ui/components';

export default function TemplatePopupView({ ctx }: ModuleUiProps) {
  const [status, setStatus] = useState('Ready');

  return (
    <Card>
      <p style={{ marginTop: 0 }}>{status}</p>
      <Button
        variant="primary"
        onClick={() => {
          void ctx.messaging.sendToBackground('ping').then((res) => {
            setStatus(JSON.stringify(res));
          });
        }}
      >
        Ping background
      </Button>
    </Card>
  );
}
