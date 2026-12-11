import { useRef, type ReactNode } from 'react';
import { Block } from 'konsta/react';

export function ItemMenu({
  label,
  children,
  inverse = false,
}: {
  label: string;
  children: ReactNode;
  inverse?: boolean;
}) {
  const menuRef = useRef<HTMLDetailsElement>(null);

  return (
    <details ref={menuRef} className="item-menu relative">
      <summary
        aria-label={label}
        className={`flex size-11 list-none items-center justify-center text-xl ${inverse ? 'text-white' : 'text-primary'}`}
      >
        ⋯
      </summary>
      <Block
        strong
        outline
        className="absolute right-0 z-40 m-0! flex min-w-44 flex-col rounded-xl p-2! shadow-lg"
        onClick={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest('button') &&
            menuRef.current
          ) {
            menuRef.current.open = false;
          }
        }}
      >
        {children}
      </Block>
    </details>
  );
}
