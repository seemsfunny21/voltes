-- Store real first/last name separately from the unique login nickname.
alter table public.voltes_riders
  add column if not exists first_name text,
  add column if not exists last_name text;

create or replace function public.voltes_member_register(
  p_name text,p_first_name text,p_last_name text,
  p_hash text,p_salt text,p_iterations integer
) returns uuid language plpgsql security invoker
set search_path = public as $$
declare new_id uuid;
begin
  if p_name<>btrim(p_name) or char_length(p_name) not between 2 and 70
     or p_first_name<>btrim(p_first_name) or char_length(p_first_name) not between 1 and 50
     or p_last_name<>btrim(p_last_name) or char_length(p_last_name) not between 1 and 50
     or p_hash !~ '^[0-9a-f]{64}$'
     or p_salt !~ '^[0-9a-f]{32}$'
     or p_iterations not between 100000 and 600000 then
    raise exception 'invalid member registration' using errcode='22023';
  end if;
  insert into public.voltes_riders(name,first_name,last_name,member)
    values (p_name,p_first_name,p_last_name,true)
    returning id into new_id;
  insert into public.voltes_member_credentials(member_id,password_hash,salt,iterations)
    values(new_id,p_hash,p_salt,p_iterations);
  return new_id;
end;
$$;
revoke all on function public.voltes_member_register(text,text,text,text,text,integer)
 from public,anon,authenticated;
grant execute on function public.voltes_member_register(text,text,text,text,text,integer)
 to service_role;
